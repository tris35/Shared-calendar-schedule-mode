// calendar.js — Calendar：月和年 · Calendar: month and year views
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= Calendar =================
async function renderCalendar() {
  state.cursor ||= ymdIn(Date.now()).slice(0, 7);
  state.sel ||= ymdIn(Date.now());
  state.calView ||= "month"; // 每次打开都是「月」
  const [y, m] = state.cursor.split("-").map(Number);
  const yearView = state.calView === "year", dayView = state.calView === "day";
  const monthName = yearView ? new Date(Date.UTC(y, 0, 1)).toLocaleDateString(loc(), { year: "numeric", timeZone: "UTC" })
    : new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(loc(), { year: "numeric", month: PHONE() ? "short" : "long", timeZone: "UTC" }); // 手机：Nov 2026
  $("#main").innerHTML = topBar(t("nav_calendar"), `<button class="btn ghost search-btn" id="search-btn" aria-label="${t("search")}">${ICON.search}<span class="t">${t("search")}</span></button>` + (canEdit() ? `<button class="icon-btn" id="trash-btn" aria-label="${t("trash")}" title="${t("trash")}">${ICON.trash}</button>` : "")) + (canEdit() ? `<button class="fab" id="new-ev" aria-label="${t("new_event")}" title="${t("new_event")}">${ICON.plus}</button>` : "") + `
    <section class="page wide">
      <button class="warn-bar" id="untag-bar" hidden></button>
      <div class="cal-head">
        <button class="icon-btn" id="prev" aria-label="‹">${ICON.left}</button>
        ${yearView ? `<div class="cal-month" id="cal-month">${esc(monthName)}</div>` : `<button type="button" class="cal-month mp-btn" id="cal-month" aria-expanded="${!!state.mpOpen}" aria-controls="mpick">${esc(monthName)}<span class="mp-car" aria-hidden="true">▾</span></button>`}
        <button class="icon-btn" id="next" aria-label="›">${ICON.right}</button>
        <button class="btn ghost sm" id="today">${t("today")}</button>
        ${viewCapsule()}
        ${state.calView === "month" ? zoomSeg() : ""}
      </div>
      ${yearView ? "" : `<div class="mpick${state.mpOpen ? " open" : ""}" id="mpick"><div>${dayView ? `<div class="mini" id="mini"></div>` : ""}<div class="mstrip" id="mstrip">${monthStrip()}</div></div></div>`}
      ${yearView ? `<div class="year-grid" id="year"></div>` : dayView ? `<div class="card day-page" id="day-page"></div>` : `<div class="cal-grid" id="grid"></div>
      <div class="card"><div class="card-head"><h2 id="day-title"></h2></div><div class="day-list" id="day-list"></div></div>`}
    </section>`;
  $("#prev").onclick = () => (yearView ? moveYear(-1) : moveMonth(-1));
  $("#next").onclick = () => (yearView ? moveYear(1) : moveMonth(1));
  $("#today").onclick = () => { state.cursor = ymdIn(Date.now()).slice(0, 7); state.sel = ymdIn(Date.now()); renderCalendar(); };
  wireViewCapsule();
  // 左右滑：月 → 上 / 下个月；年 → 上 / 下一年
  const area = $(yearView ? "#year" : dayView ? "#day-page" : "#grid");
  let sx = 0, sy = 0;
  area.addEventListener("touchstart", (e) => { const p = e.touches[0]; sx = p.clientX; sy = p.clientY; }, { passive: true });
  area.addEventListener("touchend", (e) => {
    const p = e.changedTouches[0], dx = p.clientX - sx, dy = p.clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dayView) stepDay(state.sel, dx < 0 ? 1 : -1); else (yearView ? moveYear : moveMonth)(dx < 0 ? 1 : -1); }
  }, { passive: true });
  $("#new-ev")?.addEventListener("click", () => openForm(null, state.sel));
  $("#trash-btn")?.addEventListener("click", openTrash);
  $("#search-btn").addEventListener("click", openSearch);
  $("#untag-bar").onclick = openUntagged;
  // 手机：上面那排图示（搜索、回收站、新增、通知）搬进月份那一排，少一排；点月份 = 回到今天
  if (PHONE()) {
    const head = $(".cal-head"), ctr = $(".top .controls");
    if (head && ctr) { ctr.classList.add("cal-tools"); head.append(ctr); const sw = $("#cal-sw"); if (sw) head.append(sw); $(".top")?.remove(); } // 日历切换放在「年 / 月」那一排
  }
  // 按月份 → 打开 / 收起：月份横条（「日」还有小月历）
  if (!yearView) wireMonthPicker();
  if (yearView) { await loadYear(); loadUntagged(); return; }
  drawGrid(); drawMini(); drawDayPage();
  await loadMonth();
  loadUntagged();
}
function moveYear(n) {
  const y = Number(state.cursor.slice(0, 4)) + n;
  state.cursor = `${y}-${state.cursor.slice(5, 7)}`;
  state.sel = `${y}-${state.sel.slice(5)}`.slice(0, 10);
  if (state.sel.slice(5) === "02-29" && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) state.sel = `${y}-02-28`;
  renderCalendar();
}
// ---------------- 年：12 个小月份，越忙的日子越蓝；点日子 = 打开那天的时间表 ----------------
async function loadYear() {
  const y = Number(state.cursor.slice(0, 4));
  state.loadingMonth = true; drawYear();
  try { state.events = await api(`/api/events?from=${encodeURIComponent(wallToIso(`${y}-01-01`))}&to=${encodeURIComponent(wallToIso(`${y + 1}-01-01`))}`); }
  catch (e) { state.loadingMonth = false; if (e.status === 409) return boot(); return fail(e); }
  state.loadingMonth = false; state.eventsYear = y;
  drawYear();
  refreshDay();
}
function drawYear() {
  const box = $("#year"); if (!box) return;
  const y = Number(state.cursor.slice(0, 4)), map = state.loadingMonth ? new Map() : byDay(), today = ymdIn(Date.now());
  const dows = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(loc(), { weekday: "narrow", timeZone: "UTC" }));
  box.innerHTML = Array.from({ length: 12 }, (_, i) => {
    const mm = String(i + 1).padStart(2, "0"), first = `${y}-${mm}-01`;
    const lead = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7, n = new Date(Date.UTC(y, i + 1, 0)).getUTCDate();
    const cells = Array.from({ length: lead }, () => "<span></span>").join("") + Array.from({ length: n }, (_, k) => {
      const d = `${y}-${mm}-${String(k + 1).padStart(2, "0")}`, c = (map.get(d) || []).length;
      return `<button type="button" class="yd ${c >= 5 ? "b3" : c >= 3 ? "b2" : c ? "b1" : ""} ${d === today ? "today" : ""}" data-yday="${d}" aria-label="${esc(fmtDay(d))}${c ? ` · ${c}` : ""}">${k + 1}</button>`;
    }).join("");
    return `<div class="ym ${state.loadingMonth ? "loading" : ""}"><button type="button" class="ym-name ${`${y}-${mm}` === today.slice(0, 7) ? "cur" : ""}" data-ymonth="${y}-${mm}">${esc(new Date(Date.UTC(y, i, 1)).toLocaleDateString(loc(), { month: "long", timeZone: "UTC" }))}</button>
      <div class="ym-grid">${dows.map((d) => `<i>${esc(d)}</i>`).join("")}${cells}</div></div>`;
  }).join("");
  box.onclick = (e) => {
    const d = e.target.closest("[data-yday]"); if (d && !state.loadingMonth) { state.sel = d.dataset.yday; return openDay(state.sel); }
    const m = e.target.closest("[data-ymonth]"); if (m) { state.cursor = m.dataset.ymonth; state.sel = m.dataset.ymonth + "-01"; state.calView = "month"; renderCalendar(); }
  };
}
function moveMonth(n) {
  const [y, m] = state.cursor.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  state.cursor = d.toISOString().slice(0, 7);
  state.sel = state.cursor + "-01";
  renderCalendar();
}
function gridDays() {
  const first = state.cursor + "-01";
  const dow = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7; // 星期一开始
  const start = addDays(first, -dow);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
async function loadMonth() {
  const days = gridDays();
  state.loadingMonth = true; drawGrid(); drawMini(); drawDayPage();
  try {
    state.events = await api(`/api/events?from=${encodeURIComponent(wallToIso(days[0]))}&to=${encodeURIComponent(wallToIso(addDays(days[41], 1)))}`);
  } catch (e) { state.loadingMonth = false; drawGrid(); if (e.status === 409) return boot(); return fail(e); }
  state.loadingMonth = false;
  drawGrid(); drawMini(); drawDayPage();
  refreshDay();
}
function eventDays(e) {
  const s = ymdIn(e.start);
  let last = s;
  if (e.end) { const endMs = Date.parse(e.end) - (e.all_day ? 1 : 0); if (endMs > Date.parse(e.start)) last = ymdIn(endMs); }
  const out = [];
  for (let d = s; d <= last && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out;
}
function byDay() {
  const map = new Map();
  for (const e of state.events) for (const d of eventDays(e)) { if (!map.has(d)) map.set(d, []); map.get(d).push(e); }
  for (const list of map.values()) list.sort((a, b) => b.all_day - a.all_day || a.start.localeCompare(b.start));
  return map;
}
// ---------------- 月视图缩放：小圆点 → 颜色条 → 标题（手机两指捏合；电脑 Ctrl + 滚轮 或上面的按钮） ----------------
const ZOOMS = ["dots", "lines", "titles"];
const monthZoom = () => (ZOOMS.includes(store.get("month_zoom")) ? store.get("month_zoom") : "titles");
function zoomSeg() {
  const z = monthZoom(), ic = { dots: "•••", lines: "▬", titles: "Aa" };
  return `<div class="zoom-seg" role="group" aria-label="${t("mz_label")}">${ZOOMS.map((k) => `<button type="button" data-mz="${k}" aria-pressed="${k === z}" aria-label="${t("mz_" + k)}" title="${t("mz_" + k)}">${ic[k]}</button>`).join("")}</div>`;
}
function setZoom(z) {
  if (!ZOOMS.includes(z) || z === monthZoom()) return;
  store.set("month_zoom", z);
  $$(".zoom-seg [data-mz]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mz === z)));
  const g = $("#grid"); if (!g) return;
  g.classList.add("zooming"); drawGrid(); requestAnimationFrame(() => requestAnimationFrame(() => g.classList.remove("zooming")));
}
const zoomStep = (dir) => setZoom(ZOOMS[Math.max(0, Math.min(2, ZOOMS.indexOf(monthZoom()) + dir))]);
function wireZoom() {
  $(".zoom-seg")?.addEventListener("click", (e) => { const b = e.target.closest("[data-mz]"); if (b) setZoom(b.dataset.mz); });
  const g = $("#grid"); if (!g || g.dataset.zoomWired) return;
  g.dataset.zoomWired = "1";
  // 手机：两指捏合（张开 = 看更多字，捏合 = 小圆点）
  let d0 = 0;
  const dist = (ts) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
  g.addEventListener("touchstart", (e) => { if (e.touches.length === 2) d0 = dist(e.touches); }, { passive: true });
  g.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 2 || !d0) return;
    e.preventDefault();
    const r = dist(e.touches) / d0;
    if (r > 1.25) { zoomStep(1); d0 = dist(e.touches); } else if (r < 0.8) { zoomStep(-1); d0 = dist(e.touches); }
  }, { passive: false });
  g.addEventListener("touchend", (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  // 电脑：Ctrl + 滚轮（触控板两指捏合也是这个）
  let acc = 0, last = 0;
  g.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (Date.now() - last > 400) acc = 0;
    acc += e.deltaY; last = Date.now();
    if (acc < -40) { zoomStep(1); acc = 0; } else if (acc > 40) { zoomStep(-1); acc = 0; }
  }, { passive: false });
}
function drawGridZoomed(grid, map, today, days, dows, z) {
  const MAX = z === "dots" ? 4 : PHONE() ? 4 : 6;
  grid.innerHTML = dows.map((d, i) => `<div class="cal-dow" style="grid-row:1;grid-column:${i + 1}">${esc(d)}</div>`).join("") + days.map((d, idx) => {
    const list = state.loadingMonth ? [] : map.get(d) || [];
    const marks = list.slice(0, MAX).map((e) => `<i style="--c:${esc(evColor(e))}"></i>`).join("");
    const extra = Math.max(0, list.length - MAX);
    return `<button class="cal-cell ${d.slice(0, 7) !== state.cursor ? "out" : ""} ${d === today ? "today" : ""} ${d === state.sel ? "sel" : ""}" data-day="${d}" aria-label="${esc(fmtDay(d))}${list.length ? ` · ${list.length}` : ""}" style="grid-row:${Math.floor(idx / 7) + 2};grid-column:${(idx % 7) + 1}">
      <span class="cal-num">${Number(d.slice(8))}</span><span class="${z === "dots" ? "mz-dots" : "mz-lines"}" aria-hidden="true">${marks}</span>${extra ? `<span class="chip-more">+${extra}</span>` : ""}</button>`;
  }).join("");
}
function drawGrid() {
  const grid = $("#grid"); if (!grid) return;
  const map = byDay(), today = ymdIn(Date.now()), days = gridDays();
  const z = monthZoom();
  grid.dataset.zoom = z;
  const dows = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(loc(), { weekday: "short", timeZone: "UTC" }));
  if (z !== "titles") {
    drawGridZoomed(grid, map, today, days, dows, z);
    grid.onclick = (e) => { const c = e.target.closest("[data-day]"); if (!c) return; state.sel = c.dataset.day; drawGrid(); openDay(state.sel); };
    wireZoom(); drawDay(map); return;
  }
  // 全天 / 跨好几天的活动：在每一周的最上面画成一条长条（像 Google 日历）；有时间的活动照旧是小块
  const isBar = (e) => e.all_day || eventDays(e).length > 1;
  const MAXR = PHONE() ? 2 : 4, max = PHONE() ? 2 : 3;
  const bars = [], used = new Map(), hiddenOn = new Map();
  if (!state.loadingMonth) for (let w = 0; w < 6; w++) {
    const wk = days.slice(w * 7, w * 7 + 7), ws = wk[0], we = wk[6];
    const seen = new Set(), segs = [];
    for (const d of wk) for (const e of map.get(d) || []) if (isBar(e) && !seen.has(e.id)) {
      seen.add(e.id); const ds = eventDays(e);
      segs.push({ e, from: ds[0] < ws ? ws : ds[0], to: ds[ds.length - 1] > we ? we : ds[ds.length - 1], len: ds.length, cl: ds[0] < ws, cr: ds[ds.length - 1] > we });
    }
    segs.sort((a, b) => b.len - a.len || a.from.localeCompare(b.from) || a.e.title.localeCompare(b.e.title)); // 长的在上面
    const rows = [];
    for (const g of segs) { let r = 0; while ((rows[r] || []).some((o) => !(g.to < o.from || g.from > o.to))) r++; (rows[r] ||= []).push(g); g.row = r; }
    for (const g of segs) {
      const i = wk.indexOf(g.from), j = wk.indexOf(g.to);
      if (g.row >= MAXR) { for (let k = i; k <= j; k++) hiddenOn.set(wk[k], (hiddenOn.get(wk[k]) || 0) + 1); continue; }
      for (let k = i; k <= j; k++) used.set(wk[k], Math.max(used.get(wk[k]) || 0, g.row + 1));
      bars.push(`<button type="button" class="cal-bar ${g.cl ? "cl" : ""} ${g.cr ? "cr" : ""} ${untaggedEv(g.e) ? "untag" : ""}" data-ev="${g.e.id}" title="${esc(g.e.title)}"
        style="grid-row:${w + 2};grid-column:${i + 1} / ${j + 2};--row:${g.row};--c:${esc(evColor(g.e))};--ink:${inkOf(evColor(g.e))}"><b class="raw">${esc(g.e.title)}</b></button>`);
    }
  }
  // 同一周每一天都留一样高的位置给长条，下面的小块才会对齐
  const weekUsed = (w) => Math.max(0, ...days.slice(w * 7, w * 7 + 7).map((d) => used.get(d) || 0));
  grid.innerHTML = dows.map((d, i) => `<div class="cal-dow" style="grid-row:1;grid-column:${i + 1}">${esc(d)}</div>`).join("") + days.map((d, idx) => {
    const list = state.loadingMonth ? [] : (map.get(d) || []).filter((e) => !isBar(e));
    const fake = state.loadingMonth ? Array.from({ length: (d.charCodeAt(9) + d.charCodeAt(8)) % 3 }, (_, k) => sk("sk-chip", `animation-delay:${(k * 0.1 + (Number(d.slice(8)) % 7) * 0.05).toFixed(2)}s`)).join("") : "";
    const chips = fake + list.slice(0, max).map((e) => `<span class="chip ${untaggedEv(e) ? "untag" : ""}" style="--c:${esc(evColor(e))};--ink:${inkOf(evColor(e))}"><b class="raw">${esc(e.title)}</b></span>`).join("");
    const extra = (hiddenOn.get(d) || 0) + Math.max(0, list.length - max), rowsH = weekUsed(Math.floor(idx / 7));
    return `<button class="cal-cell ${d.slice(0, 7) !== state.cursor ? "out" : ""} ${d === today ? "today" : ""} ${d === state.sel ? "sel" : ""}" data-day="${d}" aria-label="${esc(fmtDay(d))}" style="grid-row:${Math.floor(idx / 7) + 2};grid-column:${(idx % 7) + 1}">
      <span class="cal-num">${Number(d.slice(8))}</span>${rowsH ? `<span class="bar-pad" style="height:calc(var(--bar-h) * ${rowsH})"></span>` : ""}${chips}${extra ? `<span class="chip-more">+${extra}</span>` : ""}</button>`;
  }).join("") + bars.join("");
  // 长条的位置：日期数字的下面
  const num = grid.querySelector(".cal-cell .cal-num");
  if (num) grid.style.setProperty("--bar-top", `${Math.round((num.getBoundingClientRect().bottom - num.closest(".cal-cell").getBoundingClientRect().top) / (parseFloat(getComputedStyle(document.documentElement).zoom) || 1) + 3)}px`);
  grid.onclick = (e) => {
    const bar = e.target.closest(".cal-bar"); if (bar) return openDetail(Number(bar.dataset.ev)); // 点长条 = 直接打开活动
    const c = e.target.closest("[data-day]"); if (!c) return;
    state.sel = c.dataset.day; drawGrid();
    openDay(state.sel);
  };
  wireZoom();
  drawDay(map);
}

// ---------------- 年 / 月：玻璃胶囊（点开像水滴分成两颗，选好后融回一颗） ----------------
const CAL_VIEWS = ["year", "month", "day"];
function viewCapsule() {
  return `<div class="vcap view-seg" role="group" aria-label="${t("view")}">
    <div class="vcap-blobs" aria-hidden="true">${CAL_VIEWS.map((k) => `<span class="vcap-blob${k === state.calView ? " on" : ""}" data-vb="${k}"></span>`).join("")}</div>
    <div class="vcap-labs">${CAL_VIEWS.map((k) => `<button type="button" class="vcap-lab${k === state.calView ? " on cur" : ""}" data-cv="${k}" aria-pressed="${k === state.calView}" aria-expanded="false" ${k === state.calView ? "" : 'tabindex="-1"'}>${t("cv_" + k)}<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>`).join("")}</div></div>`;
}
function wireViewCapsule() {
  const cap = $(".vcap"); if (!cap) return;
  const step = () => { const cs = getComputedStyle(cap); return parseFloat(cs.getPropertyValue("--bw")) + parseFloat(cs.getPropertyValue("--gap")); };
  const place = (open, pick = state.calView) => {
    cap.classList.toggle("open", open);
    CAL_VIEWS.forEach((k, i) => {
      // 收起：全部在同一个位置（看起来是一颗）；打开：从左到右分开
      const x = open ? (i - (CAL_VIEWS.length - 1)) * step() : 0;
      const lab = $(`[data-cv="${k}"]`, cap), blob = $(`[data-vb="${k}"]`, cap);
      [lab, blob].forEach((el) => el.style.setProperty("--x", x + "px"));
      const on = k === pick;
      lab.classList.toggle("on", on); lab.classList.toggle("cur", on); blob.classList.toggle("on", on);
      lab.setAttribute("aria-expanded", String(open));
      if (open || on) lab.removeAttribute("tabindex"); else lab.tabIndex = -1;
      blob.style.setProperty("--s", open || on ? 1 : 0.7); // 没选的那颗缩小、融回去
    });
  };
  cap.onclick = (e) => {
    const b = e.target.closest("[data-cv]"); if (!b) return;
    if (!cap.classList.contains("open")) { chime("ok"); place(true); return; }
    const v = b.dataset.cv; place(false, v);
    if (v === state.calView) return;
    chime("ok");
    // 等融回去的动画跑一下再换画面
    setTimeout(() => { state.calView = v; if (v === "day" && typeof dayModeNow !== "undefined") dayModeNow = "time"; renderCalendar(); $(`.vcap [data-cv="${v}"]`)?.focus(); }, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 380);
  };
  cap.onkeydown = (e) => { if (e.key === "Escape" && cap.classList.contains("open")) { e.stopPropagation(); place(false); $(`[data-cv="${state.calView}"]`, cap).focus(); } };
  place(false);
}
document.addEventListener("click", (e) => { const cap = $(".vcap.open"); if (cap && !cap.contains(e.target)) { cap.classList.remove("open"); wireViewCapsule(); } });

// ---------------- 按月份打开：月份横条 + 小月历（日） ----------------
function monthStrip() {
  const [y, m] = state.cursor.split("-").map(Number);
  let h = PHONE() ? `<button type="button" class="mchip today-chip" data-mtoday>${t("today")}</button>` : "";
  for (let i = -6; i <= 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1)), ym = d.toISOString().slice(0, 7);
    if (d.getUTCMonth() === 0) h += `<span class="mchip myr">${d.getUTCFullYear()}</span>`;
    h += `<button type="button" class="mchip${ym === state.cursor ? " on" : ""}" data-ym="${ym}" ${ym === state.cursor ? 'aria-current="date"' : ""}>${esc(new Date(Date.UTC(y, m - 1 + i, 1)).toLocaleDateString(loc(), { month: "short", timeZone: "UTC" }))}</button>`;
  }
  return h;
}
function centerStrip() {
  const s = $("#mstrip"), on = s && $(".mchip.on", s); if (!on) return;
  s.scrollLeft = on.offsetLeft - s.clientWidth / 2 + on.clientWidth / 2;
}
function wireMonthPicker() {
  const btn = $("#cal-month"), box = $("#mpick"); if (!btn || !box) return;
  btn.onclick = () => {
    state.mpOpen = !state.mpOpen; chime("ok");
    box.classList.toggle("open", state.mpOpen); btn.setAttribute("aria-expanded", String(state.mpOpen));
    if (state.mpOpen) centerStrip();
  };
  if (state.mpOpen) requestAnimationFrame(centerStrip);
  $("#mstrip").onclick = (e) => {
    if (e.target.closest("[data-mtoday]")) return $("#today").click();
    const c = e.target.closest("[data-ym]"); if (!c || c.dataset.ym === state.cursor) return;
    chime("ok");
    const today = ymdIn(Date.now());
    state.cursor = c.dataset.ym;
    state.sel = today.slice(0, 7) === state.cursor ? today : state.cursor + "-01";
    renderCalendar();
  };
}
// 小月历：每天下面有彩色小点（最多 3 个，再多就「+」）；点一天 → 下面换成那天
function drawMini() {
  const box = $("#mini"); if (!box) return;
  const map = state.loadingMonth ? new Map() : byDay(), today = ymdIn(Date.now());
  const dows = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(loc(), { weekday: "narrow", timeZone: "UTC" }));
  box.innerHTML = dows.map((w) => `<span class="mini-h">${esc(w)}</span>`).join("") + gridDays().map((d) => {
    if (d.slice(0, 7) !== state.cursor) return "<span></span>";
    const list = map.get(d) || [];
    return `<button type="button" class="mini-d${d === today ? " today" : ""}${d === state.sel ? " sel" : ""}" data-mday="${d}" aria-label="${esc(fmtDay(d))}${list.length ? ` · ${list.length}` : ""}"><b>${Number(d.slice(8))}</b><span class="mini-dots">${list.slice(0, 3).map((e) => `<i style="--c:${esc(evColor(e))}"></i>`).join("")}${list.length > 3 ? "<em>+</em>" : ""}</span></button>`;
  }).join("");
  box.onclick = (e) => { const c = e.target.closest("[data-mday]"); if (!c) return; state.sel = c.dataset.mday; chime("ok"); drawMini(); drawDayPage(); };
}
// 「日」页面：那天的时间表（跟日的弹窗一样）
function drawDayPage() {
  const box = $("#day-page"); if (!box) return;
  if (state.loadingMonth) { box.innerHTML = skRows(3, 62); return; }
  const ymd = state.sel, b = dayBody(ymd);
  box.innerHTML = `<div class="day-head"><div class="day-date"><span>${esc(b.wk)}</span><b class="${b.isToday ? "today" : ""}">${Number(ymd.slice(8))}</b></div><div class="day-month">${esc(b.my)}</div>
    ${dayModeBtn()}<button class="icon-btn day-nav" data-step="-1" aria-label="‹">${ICON.left}</button><button class="icon-btn day-nav" data-step="1" aria-label="›">${ICON.right}</button></div>${b.html}`;
  box.onclick = (e) => dayClick(e, ymd, b.laid);
  dayScrollTo($("#day-scroll", box), ymd, b);
}
