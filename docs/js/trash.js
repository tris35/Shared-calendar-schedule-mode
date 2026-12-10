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

function openUntagged() {
  showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2>${t("untagged", { n: state.untagged.length })}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="day-list">${state.untagged.map((e) => evRow(e, true)).join("") || `<p class="empty">${t("no_events")}</p>`}</div></div></div>`,
  (d) => { d.querySelector(".day-list").onclick = (e) => { const r = e.target.closest("[data-ev]"); if (r) openDetail(Number(r.dataset.ev)); }; });
}
