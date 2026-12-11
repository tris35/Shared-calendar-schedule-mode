// trash.js — 回收站 · Recycle bin
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 回收站（5 天内可以复原） ----------------
async function openTrash() {
  chime("gear");
  const draw = (r) => {
    const left = (iso) => { const ms = Date.parse(iso) + r.days * 86400000 - Date.now(), h = Math.max(1, Math.ceil(ms / 3600000)); return h >= 48 ? t("days_left", { n: Math.ceil(h / 24) }) : t("hours_left", { n: h }); };
    return r.items.length ? r.items.map((e, i) => `<div class="item rise" style="--i:${i};border-left:4px solid ${esc(labelHex(e.label))}">
      <div class="grow"><b class="raw">${esc(e.title)}</b><div class="sub">${esc(fmtDay(ymdIn(e.start), { year: "numeric", month: "short", day: "numeric", weekday: "short" }))}${e.all_day ? "" : " · " + esc(fmtTime(e.start))}</div>
      <div class="sub">${t("deleted_by", { who: (e.deleted_by_emoji || "") + " " + e.deleted_by_name })} · ${esc(ago(e.deleted_at))} · ${left(e.deleted_at)}</div></div>
      <button class="btn sm" data-restore="${e.id}">${t("restore")}</button></div>`).join("") : `<p class="empty">${t("trash_empty")}</p>`;
  };
  const d = showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2>${t("trash")}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="list" id="trash-list">${skRows(3, 70)}</div></div></div>`);
  try { $("#trash-list", d).innerHTML = draw(await api("/api/trash")); } catch (e) { return fail(e); }
  $("#trash-list", d).onclick = async (e) => {
    const b = e.target.closest("[data-restore]"); if (!b) return;
    b.disabled = true;
    try { const r = await api(`/api/trash/${b.dataset.restore}/restore`, { method: "POST" }); $("#trash-list", d).innerHTML = draw(r); toast(t("restored")); chime("ok"); refreshCalendar(); }
    catch (er) { fail(er); b.disabled = false; }
  };
}

// 日历上「N 个活动未选模板」：搜索、勾选、全选，一次帮很多活动选模板（跟 Reports 的列表一样）
const ut = { q: "", sel: new Set(), tid: "", brand: "", tick: "", person: "", busy: false };
// keep = 从活动详情按「返回」回来：保留搜索、勾选和捲动位置
function openUntagged(keep = false, scroll = 0) {
  dlgBack = null;
  if (!keep) { ut.q = ""; ut.sel.clear(); ut.tid = ut.brand = ut.tick = ut.person = ""; }
  ut.busy = false;
  const can = canEdit();
  if (can && !calPeople) api("/api/people").then((p) => { calPeople = p; utDraw(); }).catch(() => {});
  showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2 id="ut-h"></h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">${can ? `<div class="ut-top"><input class="input ut-q" type="search" placeholder="${t("ut_search")}" aria-label="${t("ut_search")}" value="${esc(ut.q)}"><button type="button" class="btn ghost sm ut-all"></button></div>` : ""}
    <div class="day-list" id="ut-list"></div>${can ? '<div class="ut-set" id="ut-set" hidden></div>' : ""}</div></div>`,
  (d) => {
    const box = d.firstElementChild; // 每次打开都是新的，监听不会重复
    d.querySelector("#ut-list").onclick = (e) => {
      if (e.target.closest(".ut-ck")) return;
      const r = e.target.closest("[data-ev]"); if (!r) return;
      const sc = $(".dlg-body", d).scrollTop;
      dlgBack = () => openUntagged(true, sc); // 详情按「返回」→ 回到这个清单
      openDetail(Number(r.dataset.ev));
    };
    box.addEventListener("change", (e) => {
      if (e.target.classList.contains("ut-ck")) { const id = e.target.dataset.id; if (e.target.checked) ut.sel.add(id); else ut.sel.delete(id); utDraw(false); }
      else if (e.target.classList.contains("ut-person")) { ut.person = e.target.value; utDraw(false); }
    });
    box.addEventListener("input", (e) => { if (e.target.classList.contains("ut-q")) { ut.q = e.target.value.trim().toLowerCase(); utDraw(); } });
    box.addEventListener("click", (e) => {
      const b = e.target.closest(".ut-all,[data-ut],.ut-apply"); if (!b) return;
      if (b.classList.contains("ut-apply")) return utApply();
      if (b.classList.contains("ut-all")) {
        const vis = utVisible(), allOn = vis.length && vis.every((x) => ut.sel.has(String(x.id)));
        vis.forEach((x) => (allOn ? ut.sel.delete(String(x.id)) : ut.sel.add(String(x.id))));
      } else { ut[b.dataset.ut] = b.dataset.v; if (b.dataset.ut === "tid") ut.tick = ""; }
      chime("tap"); utDraw(false);
    });
    utDraw();
    if (scroll) $(".dlg-body", d).scrollTop = scroll;
  });
}
const utVisible = () => state.untagged.filter((e) => !ut.q || String(e.title || "").toLowerCase().includes(ut.q));
const utTpl = () => tplOf(ut.tid);
const utReady = () => { const k = utTpl()?.kind; return ut.sel.size && k && (k === "normal" || (ut.brand && ut.tick && ut.person)); };
function utDraw(list = true) {
  const d = $("#dlg"); if (!$("#ut-list", d)) return;
  const ids = new Set(state.untagged.map((e) => String(e.id)));
  [...ut.sel].forEach((id) => { if (!ids.has(id)) ut.sel.delete(id); });
  $("#ut-h", d).textContent = t("untagged", { n: state.untagged.length });
  const can = canEdit(), vis = utVisible();
  if (list) $("#ut-list", d).innerHTML = vis.map((e) => can
    ? `<div class="ut-row"><input type="checkbox" class="ut-ck" data-id="${e.id}" aria-label="${esc(e.title)}"${ut.sel.has(String(e.id)) ? " checked" : ""}>${evRow(e, true)}</div>`
    : evRow(e, true)).join("") || `<p class="empty">${t("no_events")}</p>`;
  else $$(".ut-ck", d).forEach((c) => { c.checked = ut.sel.has(c.dataset.id); });
  if (!can) return;
  const allOn = vis.length && vis.every((x) => ut.sel.has(String(x.id)));
  const ab = $(".ut-all", d); ab.textContent = allOn ? t("ut_none") : t("ut_all") + (ut.q ? `（${vis.length}）` : ""); ab.disabled = !vis.length;
  const box = $("#ut-set", d);
  if (!ut.sel.size) { box.innerHTML = ""; box.hidden = true; return; }
  box.hidden = false;
  const tpl = utTpl(), L = (k) => tplLabel(tpl, k);
  const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-ut="${key}" data-v="${esc(v)}" aria-pressed="${ut[key] === v}">${esc(l)}</button>`).join("")}</div>`;
  const row = (label, inner) => `<div class="ut-line"><span class="tick-l">${label}</span>${inner}</div>`;
  const ticks = tpl && tpl.kind !== "normal" ? row(esc(L("brand")), seg("brand", [["Legends", L("Legends")], ["WM", L("WM")]]))
    + row(esc(L("type")), tpl.kind === "photo" ? seg("tick", [["non_all_soft", L("non_all_soft")], ["all_soft", L("all_soft")]]) : seg("tick", [["visit", L("visit")], ["vc", L("vc")]]))
    + row(t("person_ic"), `<select class="input ut-person" aria-label="${t("person_ic")}"><option value="">${t("choose_person")}</option>${(calPeople || []).map((u) => `<option value="${u.id}"${String(u.id) === ut.person ? " selected" : ""}>${esc((u.emoji ? u.emoji + " " : "") + u.name)}</option>`).join("")}</select>`) : "";
  box.innerHTML = `<div class="ut-n">${t("ut_sel", { n: ut.sel.size })}</div>${row(t("template"), seg("tid", (state.config.templates || []).map((x) => [x.id, tplName(x)])))}${ticks}
    <button type="button" class="btn ut-apply"${utReady() && !ut.busy ? "" : " disabled"}>${ut.busy ? t("ut_applying") : t("ut_apply", { n: ut.sel.size })}</button>`;
}
async function utApply() {
  if (!utReady() || ut.busy) return;
  const k = utTpl().kind;
  const items = [...ut.sel].map((id) => ({ id: Number(id), template_id: ut.tid, ...(k === "normal" ? {} : { brand: ut.brand, person_id: Number(ut.person), [k === "photo" ? "soft" : "sales_type"]: ut.tick }) }));
  ut.busy = true; utDraw(false);
  try {
    const r = await api("/api/events/bulk-ticks", { method: "POST", body: { items } });
    ut.sel.clear(); ut.busy = false; ut.q = ""; const q = $("#dlg .ut-q"); if (q) q.value = "";
    await loadUntagged(); refreshCalendar(); utDraw(); chime("ok");
    utToast(t("ut_done", { n: items.length }), r.before);
  } catch (e) { ut.busy = false; utDraw(false); fail(e); }
}
// 右上角（手机在下面）的通知：20 秒，可以复原
let utToastT = null;
function utToast(text, undo) {
  let el = $(".ut-toast");
  if (!el) { el = document.createElement("div"); el.className = "ut-toast"; el.setAttribute("role", "status"); }
  const host = $("#dlg")?.open ? $("#dlg") : document.body; // 弹窗开着时，放进弹窗里才按得到
  if (el.parentNode !== host) host.append(el);
  el.innerHTML = `<span class="ut-ic" aria-hidden="true">✓</span><span class="ut-msg">${esc(text)}</span>${undo ? `<button type="button" class="ut-undo">${t("restore")}</button>` : ""}<button type="button" class="ut-x" aria-label="${t("close")}">✕</button><i class="ut-bar"></i>`;
  el.hidden = false; el.classList.remove("in"); void el.offsetWidth; el.classList.add("in");
  clearTimeout(utToastT); utToastT = setTimeout(() => { el.hidden = true; }, 20000);
  el.querySelector(".ut-x").onclick = () => { clearTimeout(utToastT); el.hidden = true; };
  const u = el.querySelector(".ut-undo");
  if (u) u.onclick = async () => {
    u.disabled = true;
    try { await api("/api/events/bulk-ticks", { method: "POST", body: { restore: true, items: undo } }); await loadUntagged(); refreshCalendar(); utDraw(); utToast(t("restored"), null); }
    catch (e) { u.disabled = false; fail(e); }
  };
}
