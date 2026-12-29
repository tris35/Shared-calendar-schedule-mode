// event-search.js — 搜索活动 · Event search
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 搜索活动（标题或备注） ----------------
// 从详情页返回：回到原来的清单（搜索结果 / 同一时间的活动），保留内容和捲动位置
let dlgBack = null;
async function searchIndex() {
  const cal = SESSION.cal;
  if (sIdx && sIdx.cal === cal && Date.now() - sIdx.at < 5 * 60_000) return sIdx.idx;
  const [, list] = await Promise.all([loadPinyin(), api("/api/events")]);
  const idx = buildIndex(list.filter((e) => !e.birthday_user_id));
  sIdx = { cal, at: Date.now(), idx };
  return idx;
}
function openSearch(back = null) {
  dlgBack = null;
  showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2>${t("search")}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body" id="s-body"><input class="input" id="s-q" type="search" enterkeyhint="search" placeholder="${t("search_ph")}" autocomplete="off" value="${esc(back?.q || "")}"><div class="day-list" id="s-list"></div></div></div>`,
  (d) => {
    d.classList.add("search-dlg"); d.addEventListener("close", () => d.classList.remove("search-dlg"), { once: true }); // 搜索时后面的页面模糊
    let timer = null, seq = 0, shown = [];
    const box = $("#s-list", d), inp = $("#s-q", d);
    const run = async () => {
      const q = inp.value.trim(), my = ++seq;
      if (!q) { box.innerHTML = ""; shown = []; return; }
      if (!sIdx) box.innerHTML = skRows(3, 58);
      let idx;
      try { idx = await searchIndex(); } catch (er) { return fail(er); }
      if (my !== seq) return;
      shown = fuzzySearch(idx, q, 100);
      setTimeout(() => fitText(box, ".ev-sub"), 0);
      box.innerHTML = shown.length ? shown.map((m) => evRow(m.e, true, m)).join("") : `<div class="empty">${t("no_results")}<button class="btn ghost sm" data-clear-q>${t("clear_search")}</button></div>`;
      $("[data-clear-q]", box)?.addEventListener("click", () => { inp.value = ""; box.innerHTML = ""; inp.focus(); });
    };
    const open = (id) => {
      const q = inp.value, scroll = $("#s-body", d).scrollTop;
      dlgBack = () => openSearch({ q, scroll }); // 关掉详情 → 回到这里
      openDetail(id);
    };
    inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 300); });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(timer); run().then(() => { if (shown[0]) open(shown[0].e.id); }); } });
    box.onclick = (ev) => { const r = ev.target.closest("[data-ev]"); if (r) open(Number(r.dataset.ev)); };
    if (back?.q) run().then(() => { $("#s-body", d).scrollTop = back.scroll || 0; });
    else setTimeout(() => inp.focus(), 30); // 按了搜索就是要打字：手机也直接出键盘
    searchIndex().catch(() => {}); // 先在背后准备好
  });
}
