/** 一行字放不下 → 把那一行的字缩小到刚好放得下（不换行、不用 …）；最小 10px */
function fitLines(root) {
  if (!root) return;
  for (const el of root.querySelectorAll(".act-bot .act-day")) { // 名字可以换行；日期那一行一定一行
    el.style.fontSize = "";
    let fs = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && fs > 10) { fs -= 0.5; el.style.fontSize = fs + "px"; }
  }
}
let fitTimer = 0;
addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => fitLines(document.getElementById("acts")), 150); });
/** 活动日期那一行（一行字）：今年的不写年份；日期、时间、「在回收站」 */
function actDay(start, allDay, deleted) {
  const y = ymdIn(start), thisYear = y.slice(0, 4) === ymdIn(new Date().toISOString()).slice(0, 4);
  const d = esc(fmtDay(y, thisYear ? { month: "short", day: "numeric", weekday: "short" } : { year: "numeric", month: "short", day: "numeric", weekday: "short" }));
  const tm = allDay ? "" : ` <span class="nw">· ${esc(fmtTime(start))}</span>`;
  const gone = deleted ? ` <span class="act-gone act-bin" title="${t("act_in_trash")}" aria-label="${t("act_in_trash")}">${ICON.trash}</span>` : "";
  return `<div class="sub act-day act-line">${ICON.calendar}<span class="nw">${d}</span>${tm}${gone}</div>`;
}
// activity.js — 最新动态 · Activity feed
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 最新动态 =================
async function renderActivity() {
  $("#main").innerHTML = topBar(t("nav_activity")) + `<section class="page act-page"><div class="card"><div class="list" id="acts">${skRows(6, 58)}</div><button class="btn ghost" id="act-more" hidden>${t("more")}</button></div></section>`;
  let items = [];
  if (!calPeople) api("/api/people").then((p) => (calPeople = p)).catch(() => {});
  // 有关联活动的那一行可以点：显示活动日期，点了打开完整资料
  // 每一行：第一行「谁做了什么」+ 右边的时间；第二行：活动日期，或模板那些的内容。每行都只有一行字（太长用 …）
  const row = (a, i) => {
    const split = a.action === "event_template" || a.action === "template_renamed"; // 「选了模板：8 个活动 → 普通」→ 两行
    const head = split ? t("a_" + a.action + "_h", { who: a.name }) : t("a_" + a.action, { who: a.name, t: a.title || "" });
    const when = `<span class="act-when" data-t="${esc(a.created_at)}" title="${esc(agoFull(a.created_at))}">${esc(ago(a.created_at))}</span>`;
    const top = `<div class="act-top"><div class="act-head">${head}</div>${when}</div>`; // 第一行（可以换行）+ 右上角的时间
    const bot = (detail) => (detail ? `<div class="act-bot">${detail}</div>` : ""); // 第二行：日期 / 内容，一定一行
    if (a.n_events > 0) return `<div class="act-grp" data-grp="${a.id}"><div class="item rise act-open act-row" style="--i:${i}" role="button" tabindex="0" aria-expanded="false" data-list="${a.id}">${avatar(a.emoji, a.color, "sm", a.avatar)}
        <div class="grow act-text">${top}${bot(split ? `<div class="sub act-line">${esc(a.title || "")}</div>` : "")}</div><span class="act-go act-chev" aria-hidden="true">›</span></div><div class="act-sub" hidden></div></div>`;
    const open = a.event_id && a.ev_exists;
    const second = a.ev_start ? actDay(a.ev_start, a.ev_all_day, a.ev_deleted) : split ? `<div class="sub act-line">${esc(a.title || "")}</div>` : "";
    const rowHtml = `<div class="item rise act-row${open ? " act-open" : ""}" style="--i:${i}" ${open ? `role="button" tabindex="0" data-ev="${a.event_id}" ${a.ev_deleted ? `data-gone="1" aria-expanded="false"` : ""}` : ""}>${avatar(a.emoji, a.color, "sm", a.avatar)}
        <div class="grow act-text">${top}${bot(second)}</div></div>`; // 只有一个活动：整行点了就打开，不用「›」
    return open && a.ev_deleted ? `<div class="act-grp">${rowHtml}<div class="act-del" hidden></div></div>` : rowHtml;
  };
  const load = async (before) => {
    try {
      const more = await api(`/api/activity${before ? `?before=${before}` : ""}`);
      // 第一次：整个清单错峰进来；按「更多」：只有新的那几笔错峰进来
      if (!before) $("#acts").innerHTML = more.length ? more.map(row).join("") : `<div class="empty">${t("no_activity")}${canEdit() ? `<button class="btn sm" data-empty-new>${ICON.plus}${t("new_event")}</button>` : ""}</div>`;
      else $("#acts").insertAdjacentHTML("beforeend", more.map(row).join(""));
      fitLines($("#acts"));
      items = [...items, ...more];
      $("#act-more").hidden = more.length < 50;
      if (!before && more[0]) { api("/api/activity/seen", { method: "POST", body: { upTo: more[0].id } }).catch(() => {}); setActUnread(0); }
    } catch (e) { fail(e); }
  };
  $("#act-more").onclick = () => load(items[items.length - 1]?.id);
  // 一次改很多活动的那一行：展开 / 收起它改了哪些活动
  const toggleList = async (r) => {
    const box = r.nextElementSibling, on = r.getAttribute("aria-expanded") !== "true";
    r.setAttribute("aria-expanded", String(on)); box.hidden = !on;
    if (!on || box.dataset.done) return;
    box.innerHTML = skRows(3, 44);
    try {
      const list = await api(`/api/activity/${r.dataset.list}/events`);
      box.dataset.done = "1";
      box.innerHTML = list.map((e) => `<div class="item act-open act-ev" role="button" tabindex="0" data-ev="${e.id}" ${e.deleted ? 'data-gone="1"' : ""}><div class="grow"><b class="raw">${esc(e.title)}</b>${actDay(e.start, e.all_day, e.deleted)}</div>${e.deleted ? "" : '<span class="act-go" aria-hidden="true">›</span>'}</div>`).join("");
    } catch (er) { box.textContent = er.message; }
  };
  // 删除的活动：展开卡片（划掉的标题和日期、历史、删除的人可以复原）
  const toggleGone = async (r) => {
    const box = r.nextElementSibling, on = r.getAttribute("aria-expanded") !== "true";
    r.setAttribute("aria-expanded", String(on)); box.hidden = !on;
    if (!on || box.dataset.done) return;
    box.innerHTML = skRows(2, 44);
    try {
      const g = await api(`/api/trash/${r.dataset.ev}`);
      box.dataset.done = "1"; box.innerHTML = goneCard(g);
      const rb = box.querySelector("[data-restore-gone]");
      if (rb) rb.onclick = async () => {
        rb.disabled = true;
        try { await api(`/api/trash/${g.id}/restore`, { method: "POST" }); toast(t("restored")); chime("ok"); refreshCalendar?.(); renderActivity(); }
        catch (er) { rb.disabled = false; fail(er); }
      };
    } catch (er) { box.dataset.done = ""; box.innerHTML = `<p class="empty">${esc(er.message)}</p>`; }
  };
  const go = (e) => {
    const l = e.target.closest("[data-list]"); if (l) return toggleList(l);
    const r = e.target.closest("[data-ev]"); if (!r) return;
    if (r.dataset.gone) return toggleGone(r);
    chime("ok"); openDetail(Number(r.dataset.ev));
  };
  $("#acts").addEventListener("click", (e) => { if (e.target.closest("[data-empty-new]")) return openForm(null, ymdIn(Date.now())); go(e); });
  // 只拦住「动态那一行」的 Enter / 空格；空状态里的「新增活动」按钮要照常能用键盘按
  $("#acts").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("[data-ev],[data-list]")) { e.preventDefault(); go(e); } });
  load();
}

// 删除的活动卡片：红线 + 划掉的标题和日期；下面是历史（建立、改了什么、删除）
const GONE_FIELDS = { title: "gf_title", time: "gf_time", notes: "gf_notes", label: "gf_label", member: "gf_member", remind: "gf_remind", location: "gf_location", url: "gf_url" };
function goneCard(g) {
  const p = (name) => (calPeople || []).find((x) => x.name === name);
  const av = (name, fb) => { const x = p(name) || fb || {}; return avatar(x.emoji || "🙂", x.color, "sm", x.avatar || ""); };
  const when = (iso) => {
    const days = (Date.now() - Date.parse(iso)) / 86400000;
    return days < 1 ? ago(iso) : days < 7 ? `${fmtDay(ymdIn(iso), { weekday: "long" })}, ${fmtTime(iso)}` : `${fmtDay(ymdIn(iso), { day: "numeric", month: "short" })}, ${fmtTime(iso)}`;
  };
  const date = fmtDay(ymdIn(g.start), { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + (g.all_day ? "" : ` · ${fmtTime(g.start)}`);
  const lines = g.log.map((l) => {
    const [kind, list = ""] = String(l.body || "").split(":");
    const fields = list.split(",").filter((x) => GONE_FIELDS[x]);
    const what = kind === "created" ? t("gl_created") : fields.length ? fields.map((x) => t(GONE_FIELDS[x])).join(lang === "zh" ? "、" : ", ") + (lang === "zh" ? "" : " ") + t("gl_updated") : t("gl_changed");
    return `<div class="gone-line" title="${esc(l.author || "")}">${av(l.author)}<span class="grow">${esc(what.charAt(0).toUpperCase() + what.slice(1))}</span><span class="sub">${esc(when(l.created_at))}</span></div>`;
  });
  lines.push(`<div class="gone-line" title="${esc(g.deleted_by?.name || "")}">${av(g.deleted_by?.name, g.deleted_by)}<span class="grow">${t("gl_deleted")}</span><span class="sub">${esc(when(g.deleted_at))}</span></div>`);
  return `<div class="gone-card"><div class="gone-head" style="--c:${esc(evColor(g))}"><div class="grow"><b class="raw">${esc(g.title)}</b><div>${esc(date)}</div></div>${av(g.deleted_by?.name, g.deleted_by)}</div>
    <div class="gone-log">${lines.join("")}</div>${g.canRestore ? `<button class="btn ghost sm" data-restore-gone>${t("restore_event")}</button>` : ""}</div>`;
}
