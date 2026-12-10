// app-shell.js — 网站主体：导航、页面切换、我的日历 · App shell: navigation, pages, calendar switcher
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 网站主体 =================
function navItems() {
  const items = [{ id: "calendar", icon: "calendar", group: "analysis" }];
  if (isAdmin()) items.push({ id: "photo", icon: "photo", group: "analysis" }, { id: "sales", icon: "sales", group: "analysis" }, { id: "rates", icon: "rates", group: "settings" });
  items.push({ id: "people", icon: "people", group: "settings" }, { id: "activity", icon: "activity", group: "settings" });
  return items;
}
function renderApp() {
  const items = navItems();
  if (!items.some((x) => x.id === state.page)) state.page = "calendar";
  const want = location.hash.slice(1);
  if (items.some((x) => x.id === want)) state.page = want;
  const cal = state.cals.find((c) => String(c.id) === store.get("cal"));
  const btn = (x) => `<button class="nav-btn" data-nav="${x.id}" ${x.id === state.page ? 'aria-current="page"' : ""}>${ICON[x.icon]}<span class="t">${t("nav_" + x.id)}</span><span class="s">${t("short_" + x.id)}</span>${x.id === "calendar" ? '<span class="count" id="untag-count" hidden></span>' : ""}${x.id === "activity" ? `<span class="count" id="act-count" ${state.actUnread ? "" : "hidden"}>${state.actUnread > 99 ? "99+" : state.actUnread}</span>` : ""}</button>`;
  $("#root").innerHTML = `<div class="app">
    <aside class="side">
      <div class="logo">${LOGO_RINGS}<div><div class="logo-name">THE LEGEND WEDDING</div>${cal?.name && cal.name.trim().toLowerCase() !== "the legend wedding" ? `<div class="logo-cal">${esc(cal.name)}</div>` : ""}</div></div>
      <nav class="nav-group" aria-label="${t("analysis")}"><div class="nav-label">${t("analysis")}</div>${items.filter((x) => x.group === "analysis").map(btn).join("")}</nav>
      <nav class="nav-group" aria-label="${t("settings")}"><div class="nav-label">${t("settings")}</div>${items.filter((x) => x.group === "settings").map(btn).join("")}</nav>
      <div class="side-foot"><button class="gear" id="gear" aria-label="${t("settings")}" title="${t("settings")}">${ICON.gear}<span class="s">${t("settings")}</span></button>
        <div class="me-chip">${avatar(state.me.emoji, state.me.color, "sm", state.me.avatar)}<span>${esc(state.me.name)}</span></div></div>
    </aside>
    <div class="main" id="main"></div></div>`;
  $(".side").addEventListener("click", (e) => {
    const side = $(".side");
    // 触控屏的电脑版（例如手机开「桌面版网站」）：点 logo 打开 / 收起侧栏
    if (e.target.closest(".logo")) { side.classList.toggle("open"); return; }
    const b = e.target.closest("[data-nav]"); if (b) { b.blur(); side.classList.remove("open"); go(b.dataset.nav); }
  });
  document.addEventListener("click", (e) => { const side = $(".side"); if (side?.classList.contains("open") && !e.target.closest(".side")) side.classList.remove("open"); });
  $("#gear").addEventListener("click", () => { chime("gear"); openSettings(); });
  renderPage();
  if (helloNext) { helloNext = false; welcome({ ...state.me, photo: state.me.avatar }, false); }
}
window.appGo = (page) => go(page);
function go(page) {
  chime(page);
  state.page = page;
  try { history.replaceState(null, "", "#" + page); } catch {}
  $$(".nav-btn").forEach((b) => (b.dataset.nav === page ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  renderPage();
  window.scrollTo({ top: 0 });
}
const CAL_COLORS = ["#2563eb", "#33b679", "#e67c73", "#8e24aa", "#f6bf26", "#039be5", "#f97316", "#ec4899"];
const calColor = (c) => c?.color || CAL_COLORS[0];
function topBar(title, controls = "") {
  const cur = state.cals.find((c) => String(c.id) === store.get("cal"));
  const sw = cur ? `<button class="cal-sw" id="cal-sw" aria-haspopup="dialog"><span class="cal-dot" style="--c:${esc(calColor(cur))}"></span><span class="cal-sw-n">${esc(cur.name)}</span><span aria-hidden="true">▾</span></button>` : "";
  return `<header class="top"><div class="top-title"><h1>${esc(title)}</h1>${sw}</div><div class="controls">${controls}
    <button class="icon-btn" id="bell" aria-label="${t("notifications")}" title="${t("notifications")}">${ICON.bell}<span class="dot" id="bell-dot" ${state.notes.unread ? "" : "hidden"}>${state.notes.unread}</span></button></div></header>`;
}
function renderPage() {
  const main = $("#main");
  const p = state.page;
  if (["photo", "sales", "rates"].includes(p)) {
    main.innerHTML = `<section class="frame-page"><div class="frame-sk" id="frame-sk">
        <div class="row" style="justify-content:space-between">${sk("", "width:220px;height:34px")}${sk("", "width:300px;height:40px")}</div>
        ${sk("", "width:min(520px,80%);height:46px")}
        <div class="sk-grid3">${sk("sk-card")}${sk("sk-card", "animation-delay:.1s")}${sk("sk-card", "animation-delay:.2s")}</div>
        <div class="sk-grid2">${sk("sk-card tall", "animation-delay:.15s")}${sk("sk-card tall", "animation-delay:.25s")}</div>
      </div><iframe title="${t("nav_" + p)}" src="dashboard.html?embed=1&page=${p}&lang=${lang}&tour=${(state.me.tours_seen || []).includes(p) ? 0 : 1}&v=265"></iframe></section>`;
    const hide = () => { const s = $("#frame-sk"); if (s) { s.classList.add("gone"); setTimeout(() => s.remove(), 400); } };
    const onMsg = (e) => { if (e.data === "dash-ready") { hide(); window.removeEventListener("message", onMsg); } };
    window.addEventListener("message", onMsg);
    setTimeout(hide, 10000);
    return;
  }
  if (p === "calendar") return renderCalendar();
  if (p === "people") return renderPeople();
  if (p === "activity") return renderActivity();
}
document.addEventListener("click", (e) => { if (e.target.closest("#bell")) openBell(); if (e.target.closest("#cal-sw")) openCalSwitch(); });
// ---------------- 我的日历：切换 / 新建 ----------------
async function useCalendar(id) {
  store.set("cal", String(id));
  await loadConfig();
  state.me = await api("/api/auth/me").catch(() => state.me);
  state.cursor = null; renderApp();
}
function openCalSwitch() {
  const roleOf = (c) => t({ owner: "role_owner", editor: "editor", viewer: "viewer" }[c.role] || "editor");
  let color = CAL_COLORS[1];
  const list = () => showDlg("#dlg2", `<div class="dlg cal-dlg">
    <div class="dlg-head"><h2>${t("my_cals")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="list" id="cal-list">${state.cals.map((c) => `<button type="button" class="cal-opt" data-cal="${c.id}" ${String(c.id) === store.get("cal") ? 'aria-current="true"' : ""}>
      <span class="cal-dot" style="--c:${esc(calColor(c))}"></span><b class="grow">${esc(c.name)}</b><span class="tag role-${c.role === "owner" ? "owner" : c.role === "viewer" ? "viewer" : "editor"}">${roleOf(c)}</span></button>`).join("")}</div>
      <button type="button" class="btn ghost" id="cal-new">${ICON.plus}${t("new_cal")}</button></div></div>`, (d) => {
    $("#cal-list", d).onclick = async (e) => { const b = e.target.closest("[data-cal]"); if (!b) return; d.close(); if (b.dataset.cal !== store.get("cal")) await useCalendar(b.dataset.cal); };
    $("#cal-new", d).onclick = () => form();
  });
  const form = () => showDlg("#dlg2", `<form class="dlg cal-dlg" id="cal-form" novalidate>
    <div class="dlg-head"><h2>${t("new_cal")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      <div class="field"><label for="cal-name">${t("name")}</label><input class="input" id="cal-name" maxlength="60" value="${t("cal_name_def", { n: state.me.name })}"></div>
      <div class="field"><span class="lbl">${t("colour")}</span><div class="swatches" id="cal-sws">${CAL_COLORS.map((c) => `<button type="button" class="sw" style="--c:${c}" data-c="${c}" aria-pressed="${c === color}" aria-label="${c}"></button>`).join("")}</div></div>
      <p class="err" id="cal-err"></p></div>
    <div class="dlg-foot"><button type="button" class="btn ghost" id="cal-back">${t("cancel")}</button><button type="submit" class="btn">${t("create_cal")}</button></div></form>`, (d) => {
    $("#cal-sws", d).onclick = (e) => { const b = e.target.closest("[data-c]"); if (!b) return; color = b.dataset.c; $$("#cal-sws .sw", d).forEach((x) => x.setAttribute("aria-pressed", String(x === b))); };
    $("#cal-back", d).onclick = () => list();
    if (!PHONE()) setTimeout(() => $("#cal-name", d)?.select(), 30);
    $("#cal-form", d).onsubmit = async (e) => {
      e.preventDefault();
      const sb = $("#cal-form [type=submit]", d); if (sb.disabled) return;
      const name = $("#cal-name", d).value.trim();
      if (!name) { fieldMsg($("#cal-name", d), $("#cal-err", d), t("name")); return focusFirst($("#cal-name", d)); }
      setBusy([sb], true);
      try {
        const r = await api("/api/calendars", { method: "POST", body: { name, color } });
        state.cals = (await api("/api/calendars")).calendars || state.cals;
        d.close(); chime("ok"); await useCalendar(r.id); toast(t("cal_made", { n: name }));
      } catch (er) { fail(er); } finally { setBusy([sb], false); }
    };
  });
  list();
}
window.addEventListener("message", async (e) => {
  if (e.origin !== location.origin || e.data?.type !== "open-event") return;
  await openDetail(Number(e.data.id));
  $("#dlg").addEventListener("close", () => { try { document.querySelector(".frame-page iframe")?.contentWindow?.TheLegendDashboard?.reload?.(); } catch {} }, { once: true });
});
