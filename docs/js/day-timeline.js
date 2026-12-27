// day-timeline.js — 一天的时间轴 · Day timeline
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 一天的时间轴（按日期打开） ----------------
const PHONE = () => window.matchMedia("(max-width:860px)").matches;
let HOUR_PX = 56; // 手机：每小时高一点，字比较放得下
function dayParts(e, ymd) {
  const s = Date.parse(e.start), end = e.end ? Date.parse(e.end) : s + 3600000;
  const s0 = Date.parse(wallToIso(ymd)), e0 = Date.parse(wallToIso(addDays(ymd, 1)));
  const a = Math.max(s, s0), b = Math.min(Math.max(end, s + 30 * 60000), e0);
  return { top: ((a - s0) / 60000) * (HOUR_PX / 60), h: Math.max(26, ((b - a) / 60000) * (HOUR_PX / 60)), a, b };
}
// 同一时间的活动（像 Google 日历）：活动的标题永远不会被别的活动盖住
// - 开始时间差不到 45 分钟（手机标题会换行：70 分钟）：并排
// - 晚这么多以上开始：可以叠在早的那个下半部（往右缩一点），早的标题还看得到
// - 有空的位置就往右伸长，不挤在窄窄一条
// 每个活动得到 left / w（占可用宽度的比例）、ind（往右缩几 px）和 z（越晚开始越上面）
function layoutDay(list, ymd) {
  const NEAR = (PHONE() ? 70 : 45) * 60000;
  const items = list.map((e) => ({ e, ...dayParts(e, ymd) })).sort((x, y) => x.a - y.a || y.b - x.b);
  const hit = (x, y) => x.a < y.b && y.a < x.b;
  // 一串连在一起的重叠活动 = 一组（gid）
  let gid = 0, prevEnd = -1;
  for (const it of items) { if (it.a >= prevEnd) gid++; it.gid = gid; prevEnd = Math.max(prevEnd, it.b); }
  const MAX = PHONE() ? 6 : 8;
  for (let g = 1; g <= gid; g++) {
    const grp = items.filter((it) => it.gid === g), cols = [];
    for (const it of grp) {
      // 先找完全空的一栏；没有就叠在「晚 45 分钟以上」的那一栏（选最近开始的）；都不行就开新一栏
      let c = cols.findIndex((col) => !col.some((p) => hit(p, it)));
      if (c < 0) {
        let best = -1, bestA = -1;
        cols.forEach((col, i) => { const on = col.filter((p) => hit(p, it)); if (on.every((p) => it.a - p.a >= NEAR)) { const la = Math.max(...on.map((p) => p.a)); if (la >= bestA) { best = i; bestA = la; } } });
        c = best;
      }
      if (c < 0) { c = cols.length; cols.push([]); }
      it.nest = cols[c].filter((p) => hit(p, it)).reduce((m, p) => Math.max(m, p.nest + 1), 0);
      it.col = c; cols[c].push(it);
    }
    const n = Math.min(cols.length, MAX);
    grp.forEach((it, i) => {
      it.z = 2 + i; it.hidden = cols.length > MAX && it.col >= MAX - 1;
      // 往右伸：右边那几栏在这段时间没有「开始时间差不到 45 分钟」的活动就可以占
      let span = 1;
      while (it.col + span < n && !cols[it.col + span].some((p) => hit(p, it) && Math.abs(p.a - it.a) < NEAR)) span++;
      if (cols.length > MAX && it.col + span > MAX - 1 && it.col < MAX - 1) span = MAX - 1 - it.col;
      const col = Math.min(it.col, n - 1);
      it.left = col / n; it.w = (it.hidden ? 1 : span) / n; it.ind = it.nest * 12;
      it.over = it.nest > 0 || cols.slice(it.col + 1, it.col + span).some((cl) => cl.some((p) => hit(p, it)));
    });
  }
  return items;
}
// 一天的时间表：换到前一天 / 下一天（换月份时先读那个月的活动）
async function stepDay(ymd, n) {
  const nd = addDays(ymd, n);
  state.sel = nd;
  if (state.calView === "day") { if (nd.slice(0, 7) !== state.cursor) { state.cursor = nd.slice(0, 7); await renderCalendar(); } else { drawMini(); drawDayPage(); } return; }
  if (state.calView === "year") { if (nd.slice(0, 4) !== state.cursor.slice(0, 4)) { state.cursor = nd.slice(0, 7); await renderCalendar(); } }
  else if (nd.slice(0, 7) !== state.cursor) { state.cursor = nd.slice(0, 7); await renderCalendar(); } else drawGrid();
  openDay(nd, n);
}
// 同一时间的全部活动；打开一个再关掉 → 回到这个清单（同一个捲动位置）
function sameList(all, scroll = 0) {
  dlgBack = null;
  showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2>${t("same_time", { n: all.length })}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="list" id="same-list">${all.map((x) => evRow(x)).join("")}</div></div></div>`, (d2) => {
    if (scroll) $(".dlg-body", d2).scrollTop = scroll;
    $("#same-list", d2).onclick = (ev2) => {
      const r = ev2.target.closest("[data-ev]"); if (!r) return;
      const sc = $(".dlg-body", d2).scrollTop;
      dlgBack = () => sameList(all, sc);
      openDetail(Number(r.dataset.ev));
    };
  });
}
// 一天的时间表（全天那一排 + 24 小时）：日的弹窗和「日」页面共用
function dayBody(ymd) {
  HOUR_PX = PHONE() ? 64 : 72;
  const list = (byDay().get(ymd) || []);
  // 跨好几天、把这一天整天盖住的活动（例如 12 日 0:00 到 13 日 2:30 PM 的请假）：这一天放在「全天」那一排
  const s0 = Date.parse(wallToIso(ymd)), e0 = Date.parse(wallToIso(addDays(ymd, 1)));
  const wholeDay = (e) => e.all_day || (e.end && Date.parse(e.start) <= s0 && Date.parse(e.end) >= e0);
  const allDay = list.filter(wholeDay), timed = list.filter((e) => !wholeDay(e));
  const d0 = new Date(ymd + "T12:00:00Z");
  const wk = d0.toLocaleDateString(loc(), { weekday: "short", timeZone: "UTC" }).toUpperCase();
  const my = d0.toLocaleDateString(loc(), { month: "long", year: "numeric", timeZone: "UTC" });
  const hourLbl = (h) => new Date(Date.UTC(2024, 0, 1, h)).toLocaleTimeString(lang === "zh" ? "zh-CN" : "en-US", { hour: "numeric", hour12: true, timeZone: "UTC" });
  const laid = layoutDay(timed, ymd);
  const more = new Map(); for (const it of laid) if (it.hidden) { if (!more.has(it.gid)) more.set(it.gid, []); more.get(it.gid).push(it); }
  const moreBtns = [...more.values()].map((hid) => { const top = Math.min(...hid.map((x) => x.top)), bot = Math.max(...hid.map((x) => x.top + x.h)), h0 = hid[0];
    return `<button class="tl-ev tl-more" data-more="${hid.map((x) => x.e.id).join(",")}" data-gid="${h0.gid}" style="z-index:${2 + h0.z};top:${top}px;height:${bot - top}px;left:calc(var(--gut) + (100% - var(--gut) - 8px) * ${h0.left});width:calc((100% - var(--gut) - 8px) * ${h0.w} - 3px)">+${hid.length}</button>`; }).join("");
  const blocks = laid.filter((it) => !it.hidden).map((it, i) => `<button class="tl-ev rise${it.over ? " tl-top" : ""}${PHONE() && it.w < 0.34 ? " tl-narrow" : ""}" data-ev="${it.e.id}" style="--i:${i};--c:${esc(evColor(it.e))};--ink:${inkOf(evColor(it.e))};z-index:${it.z};top:${it.top}px;height:${it.h}px;left:calc(var(--gut) + (100% - var(--gut) - 8px) * ${it.left} + ${it.ind}px);width:calc((100% - var(--gut) - 8px) * ${it.w} - 3px - ${it.ind}px)">
      <b>${esc(it.e.title)}</b><span>${esc(fmtTime(it.e.start))}${it.e.end ? " – " + esc(fmtTime(it.e.end)) : ""}</span></button>`).join("");
  const isToday = ymd === ymdIn(Date.now());
  const nowTop = isToday ? ((Date.now() - Date.parse(wallToIso(ymd))) / 60000) * (HOUR_PX / 60) : -1;
  const html = `${allDay.length ? `<div class="day-allday"><span class="lbl">${t("all_day_short")}</span>${allDay.map((e) => `<button class="chip" data-ev="${e.id}" style="--c:${esc(evColor(e))};--ink:${inkOf(evColor(e))}"><b class="raw">${esc(e.title)}</b></button>`).join("")}</div>` : ""}
    <div class="day-scroll" id="day-scroll"><div class="tl" style="height:${24 * HOUR_PX}px">
      ${Array.from({ length: 24 }, (_, h) => `<div class="tl-hour" data-hour="${h}" style="top:${h * HOUR_PX}px;height:${HOUR_PX}px"><span>${h ? esc(hourLbl(h)) : ""}</span></div>`).join("")}
      ${nowTop >= 0 ? `<div class="tl-now" style="top:${nowTop}px"></div>` : ""}
      ${blocks}${moreBtns}
    </div></div>`;
  if (dayMode() === "list") return { html: dayListHtml(allDay, timed), laid: [], timed: [], nowTop, isToday, wk, my, list: true };
  return { html, laid, timed, nowTop, isToday, wk, my };
}
// 一天：时间表 / 清单（左边时间，中间标题和备注，右边负责人）—— 记住上次选的
// 预设一定是时间轴；切去列表只在这次打开有效（关掉再开 → 回到时间轴）
let dayModeNow = "time";
store.set("day_mode", null);
const dayMode = () => dayModeNow;
function dayModeBtn() {
  const m = dayMode(), b = (k) => `<button type="button" data-daymode="${k}" aria-pressed="${m === k}">${t(k === "list" ? "day_list" : "day_time")}</button>`;
  return `<div class="day-seg" role="group" aria-label="${t("view")}">${b("time")}${b("list")}</div>`;
}
function dayListHtml(allDay, timed) {
  const rows = [...allDay, ...[...timed].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))];
  if (!rows.length) return `<div class="day-scroll dl-empty" id="day-scroll"><div class="empty">${t("no_events")}</div></div>`;
  const mark = (e) => (e.series_id ? '<svg class="dl-ico" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>' : "")
    + ((e.reminders?.length || (e.reminders == null && e.remind)) ? `<span class="dl-ico">${ICON.bell}</span>` : "");
  return `<div class="day-scroll dl" id="day-scroll">${rows.map((e) => {
    const whole = allDay.includes(e), who = e.person_name ? { n: e.person_name, em: e.person_emoji, c: "#64748b" } : e.creator_name ? { n: e.creator_name, em: e.creator_emoji, c: e.creator_color } : null;
    const note = (e.notes || "").split("\n").find((x) => x.trim()) || "";
    return `<button class="dl-row" data-ev="${e.id}" style="--c:${esc(evColor(e))}">
      <span class="dl-time">${whole ? esc(t("all_day")) : `${esc(fmtTime(e.start))}${e.end ? `<small>${esc(fmtTime(e.end))}</small>` : ""}`}</span>
      <span class="dl-main"><span class="dl-t"><b class="raw">${esc(e.title)}</b>${mark(e)}</span>${note ? `<small class="raw">${esc(note)}</small>` : ""}</span>
      ${who ? `<span class="dl-who" title="${esc(who.n)}">${avatar(who.em, who.c)}</span>` : `<span class="dl-who"></span>`}</button>`;
  }).join("")}</div>`;
}
function dayClick(e, ymd, laid) {
  const md = e.target.closest("[data-daymode]");
  if (md) { if (md.dataset.daymode === dayMode()) return; dayModeNow = md.dataset.daymode; chime("ok"); return state.calView === "day" && $("#day-page") && !e.target.closest("#dlg-day") ? drawDayPage() : openDay(ymd); }
  const st = e.target.closest("[data-step]"); if (st) return stepDay(ymd, Number(st.dataset.step));
  const mo = e.target.closest("[data-more]");
  if (mo) return sameList(laid.filter((x) => x.gid === Number(mo.dataset.gid)).map((x) => x.e)); // 「+N」：列出这段时间的全部活动
  const ev = e.target.closest("[data-ev]"); if (ev) return openDetail(Number(ev.dataset.ev));
  if (e.target.closest("#day-new")) return openForm(null, ymd);
  const hr = e.target.closest("[data-hour]"); if (hr && canEdit()) openForm(null, ymd, Number(hr.dataset.hour));
}
// 卷到第一个活动（或早上 8 点）
function dayScrollTo(sc, ymd, b) {
  if (b.list) return;
  const first = b.timed.length ? Math.min(...b.timed.map((e) => dayParts(e, ymd).top)) : 8 * HOUR_PX;
  sc.scrollTop = Math.max(0, Math.min(first, b.isToday ? b.nowTop : first) - HOUR_PX * 0.6);
}
// 手机：一天的视窗从下面滑上来；往下拉（或点外面）就滑下去关掉
const sheetMode = () => PHONE() && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function wireSheet(dd) {
  if (dd.dataset.sheet) return;
  dd.dataset.sheet = "1";
  const nativeClose = HTMLDialogElement.prototype.close;
  // 关掉：先滑下去再关
  dd.close = function (v) {
    if (!sheetMode() || !this.open || this.classList.contains("sheet-out")) return nativeClose.call(this, v);
    this.classList.remove("sheet-in"); this.style.transition = ""; this.style.transform = "";
    this.classList.add("sheet-out");
    setTimeout(() => { this.classList.remove("sheet-out"); nativeClose.call(this, v); }, 240);
  };
  dd.addEventListener("cancel", (e) => { if (sheetMode()) { e.preventDefault(); dd.close(); } });
  // 往下拉：从上面的把手 / 标题，或时间表已经在最上面时往下拉
  let y0 = 0, x0 = 0, dy = 0, t0 = 0, drag = false, can = false;
  dd.addEventListener("touchstart", (e) => {
    if (!sheetMode() || e.touches.length !== 1) return;
    const p = e.touches[0], sc = dd.querySelector(".day-scroll");
    can = !!e.target.closest(".sheet-grab, .day-head") || !sc || sc.scrollTop <= 0;
    y0 = p.clientY; x0 = p.clientX; dy = 0; t0 = Date.now(); drag = false;
  }, { passive: true });
  dd.addEventListener("touchmove", (e) => {
    if (!can) return;
    const p = e.touches[0], my = p.clientY - y0, mx = p.clientX - x0;
    if (!drag) { if (my > 8 && my > Math.abs(mx) * 1.2) { drag = true; dd.style.transition = "none"; } else if (Math.abs(mx) > 8 || my < -8) { can = false; return; } else return; }
    dy = Math.max(0, my);
    dd.style.transform = `translateY(${dy}px)`;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  dd.addEventListener("touchend", () => {
    if (!drag) return;
    drag = false;
    const fast = dy / Math.max(1, Date.now() - t0) > 0.6;
    if (dy > 120 || (fast && dy > 40)) { dd.style.transition = "transform .22s cubic-bezier(.4,0,1,1)"; dd.style.transform = "translateY(105%)"; setTimeout(() => { dd.style.transition = ""; dd.style.transform = ""; nativeClose.call(dd); }, 220); }
    else { dd.style.transition = "transform .25s cubic-bezier(.2,.8,.2,1)"; dd.style.transform = ""; setTimeout(() => (dd.style.transition = ""), 260); }
  }, { passive: true });
}
function openDay(ymd, dir = 0) {
  const wasOpen = !!document.getElementById("dlg-day")?.open;
  if (!wasOpen) dayModeNow = "time";
  const b = dayBody(ymd), { wk, my, isToday } = b;
  const d = showDlg("#dlg-day", `<div class="dlg day-dlg">
    <div class="sheet-grab" aria-hidden="true"><span></span></div>
    <div class="day-head"><div class="day-date"><span>${esc(wk)}</span><b class="${isToday ? "today" : ""}">${Number(ymd.slice(8))}</b></div><div class="day-month">${esc(my)}</div>
      ${dayModeBtn()}<button class="icon-btn day-nav" data-step="-1" aria-label="‹">${ICON.left}</button><button class="icon-btn day-nav" data-step="1" aria-label="›">${ICON.right}</button>
      <button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    ${canEdit() ? `<button class="day-new" id="day-new" aria-label="${t("new_event")}">${ICON.plus}<span class="t">${t("new_event")}</span></button>` : ""}
${b.html}</div>`, (dd) => {
      const box = dd.querySelector(".day-dlg");
      if (dir) box.classList.add(dir > 0 ? "slide-next" : "slide-prev");
      wireSheet(dd);
      if (!wasOpen && sheetMode()) { dd.classList.remove("sheet-in"); void dd.offsetWidth; dd.classList.add("sheet-in"); }
      // 左右滑动 → 下一天 / 前一天
      let sx = 0, sy = 0;
      box.addEventListener("touchstart", (e) => { const p = e.touches[0]; sx = p.clientX; sy = p.clientY; }, { passive: true });
      box.addEventListener("touchend", (e) => {
        const p = e.changedTouches[0], dx = p.clientX - sx, dy = p.clientY - sy;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepDay(ymd, dx < 0 ? 1 : -1);
      }, { passive: true });
      box.onclick = (e) => dayClick(e, ymd, b.laid);
    });
  dayScrollTo($("#day-scroll", d), ymd, b);
}
function refreshDay() { const d = $("#dlg-day"); if (d?.open && state.sel) openDay(state.sel); }

function evRow(e, withDate = false, m = null) {
  const tpl = tplOf(e.template_id), lab = labelOf(e);
  const when = e.all_day ? t("all_day") : fmtTime(e.start);
  const who = e.person_name ? `${e.person_emoji || ""} ${e.person_name}` : e.creator_name ? `${e.creator_emoji || ""} ${e.creator_name}` : "";
  return `<button class="ev-row" data-ev="${e.id}" style="--c:${esc(evColor(e))};--ink:${inkOf(evColor(e))}">
    <span class="ev-time">${withDate ? esc(fmtDay(ymdIn(e.start))) + "<br>" : ""}${esc(when)}</span>
    <span style="min-width:0"><div class="ev-title">${m ? highlight(e.title, m.hits, esc) : esc(e.title)}</div><div class="ev-sub">${esc([lab?.name, who].filter(Boolean).join(" · "))}</div>${m?.note ? `<div class="ev-note">${noteSnippet(e.notes, m.note, esc)}</div>` : ""}</span>
    ${untaggedEv(e) ? `<span class="tag bad">${t("untagged_title")}</span>` : tpl ? `<span class="tag">${esc(tpl.name)}</span>` : ""}</button>`;
}
function drawDay(map) {
  const list = (map || byDay()).get(state.sel) || [];
  if (state.loadingMonth) { $("#day-title").textContent = fmtDay(state.sel, { year: "numeric", month: "long", day: "numeric", weekday: "long" }); $("#day-list").innerHTML = skRows(2, 62); return; }
  $("#day-title").textContent = fmtDay(state.sel, { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  $("#day-list").innerHTML = list.length ? list.map((e) => evRow(e)).join("") : `<div class="empty">${t("no_events")}${canEdit() ? `<button class="btn sm" data-empty-new>${ICON.plus}${t("new_event")}</button>` : ""}</div>`;
  $("#day-list").onclick = (e) => { if (e.target.closest("[data-empty-new]")) return openForm(null, state.sel); const r = e.target.closest("[data-ev]"); if (r) openDetail(Number(r.dataset.ev)); };
}
async function loadUntagged() {
  try {
    const to = new Date(Date.now() + 365 * 86400000).toISOString();
    const list = await api(`/api/events?from=${encodeURIComponent(wallToIso(DASH_START))}&to=${encodeURIComponent(to)}`);
    state.untagged = list.filter(untaggedEv);
  } catch { state.untagged = []; }
  const n = state.untagged.length;
  const bar = $("#untag-bar");
  if (bar) { bar.hidden = !n; bar.innerHTML = `<span>⚠ ${t("untagged", { n })}</span><span>${t("view")} ›</span>`; }
  const c = $("#untag-count"); if (c) { c.hidden = !n; c.textContent = n; }
}
