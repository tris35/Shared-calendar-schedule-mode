// activity.js — 最新动态 · Activity feed
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 最新动态 =================
async function renderActivity() {
  $("#main").innerHTML = topBar(t("nav_activity")) + `<section class="page"><div class="card"><div class="list" id="acts">${skRows(6, 58)}</div><button class="btn ghost" id="act-more" hidden>${t("more")}</button></div></section>`;
  let items = [];
  // 有关联活动的那一行可以点：显示活动日期，点了打开完整资料
  const row = (a, i) => {
    const open = a.event_id && a.ev_exists;
    const day = a.ev_start ? `<div class="sub act-day">📅 ${esc(fmtDay(ymdIn(a.ev_start), { year: "numeric", month: "short", day: "numeric", weekday: "short" }))}${a.ev_all_day ? "" : " · " + esc(fmtTime(a.ev_start))}${a.ev_deleted ? ` · <span class="act-gone">${t("act_in_trash")}</span>` : ""}</div>` : "";
    return `<div class="item rise${open ? " act-open" : ""}" style="--i:${i}" ${open ? `role="button" tabindex="0" data-ev="${a.event_id}" ${a.ev_deleted ? 'data-gone="1"' : ""}` : ""}>${avatar(a.emoji, a.color, "sm", a.avatar)}
        <div class="grow act-text">${t("a_" + a.action, { who: a.name, t: a.title || "" })}${day}</div><span class="act-when" data-t="${esc(a.created_at)}">${esc(ago(a.created_at))}</span>${open && !a.ev_deleted ? `<span class="act-go" aria-hidden="true">›</span>` : ""}</div>`;
  };
  const load = async (before) => {
    try {
      const more = await api(`/api/activity${before ? `?before=${before}` : ""}`);
      // 第一次：整个清单错峰进来；按「更多」：只有新的那几笔错峰进来
      if (!before) $("#acts").innerHTML = more.length ? more.map(row).join("") : `<div class="empty">${t("no_activity")}${canEdit() ? `<button class="btn sm" data-empty-new>${ICON.plus}${t("new_event")}</button>` : ""}</div>`;
      else $("#acts").insertAdjacentHTML("beforeend", more.map(row).join(""));
      items = [...items, ...more];
      $("#act-more").hidden = more.length < 50;
      if (!before && more[0]) { api("/api/activity/seen", { method: "POST", body: { upTo: more[0].id } }).catch(() => {}); setActUnread(0); }
    } catch (e) { fail(e); }
  };
  $("#act-more").onclick = () => load(items[items.length - 1]?.id);
  const go = (e) => {
    const r = e.target.closest("[data-ev]"); if (!r) return;
    if (r.dataset.gone) return toast(t("act_trash_t"));
    chime("ok"); openDetail(Number(r.dataset.ev));
  };
  $("#acts").addEventListener("click", (e) => { if (e.target.closest("[data-empty-new]")) return openForm(null, ymdIn(Date.now())); go(e); });
  // 只拦住「动态那一行」的 Enter / 空格；空状态里的「新增活动」按钮要照常能用键盘按
  $("#acts").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("[data-ev]")) { e.preventDefault(); go(e); } });
  load();
}
