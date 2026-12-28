// app-shell.js — 网站主体：导航、页面切换、我的日历 · App shell: navigation, pages, calendar switcher
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 网站主体 =================
// 菜单：Calendar · Report ▸ · Recent Activity · Settings ▸（Member、Label、Access 在 Settings 里）（▸ = 二级选项，在原地展开 / 收起）
function navTree() {
  const tree = [{ id: "calendar", icon: "calendar" }];
  if (calAdmin()) tree.push({ grp: "report", icon: "sales", kids: ["photo", "sales"] });
  tree.push({ id: "activity", icon: "activity" });
  tree.push({ grp: "settings", icon: "gear", kids: ["general", "profile", "member", "label", "access"] });
  return tree;
}
// Settings 里这几项不是页面，是打开设置窗口的某一块
const SET_SECS = ["profile", "general", "google", "storage", "backup"];
function navItems() {
  return navTree().flatMap((x) => (x.kids ? x.kids : [x.id])).filter((id) => !SET_SECS.includes(id)).map((id) => ({ id }));
}
const PAGE_ALIAS = { people: "member" }; // 旧链接 #people 还能用
const navOpen = new Set((() => { try { return JSON.parse(store.get("nav_open") || '["report"]'); } catch { return ["report"]; } })());
const isPhoneNav = () => matchMedia("(max-width:860px)").matches;
function navHtml() {
  const cur = (id) => (id === state.page ? 'aria-current="page"' : "");
  const kid = (id, on) => `<button class="nav-btn nav-kid" ${SET_SECS.includes(id) ? `data-set="${id}"` : `data-nav="${id}"`} ${cur(id)} ${on ? "" : 'tabindex="-1"'}><span class="t">${t("nav_" + id)}</span></button>`;
  return navTree().map((x) => {
    if (!x.kids) return `<button class="nav-btn" data-nav="${x.id}" ${cur(x.id)}>${ICON[x.icon]}<span class="t">${t("nav_" + x.id)}</span><span class="s">${t("short_" + x.id)}</span>${x.id === "calendar" ? '<span class="count" id="untag-count" hidden></span>' : ""}</button>`;
    const on = navOpen.has(x.grp), here = x.kids.includes(state.page);
    return `<button class="nav-btn nav-parent${here ? " here" : ""}" data-grp="${x.grp}" aria-expanded="${on}" aria-controls="sub-${x.grp}">${ICON[x.icon]}<span class="t">${t("nav_" + x.grp)}</span><span class="s">${t("short_" + x.grp)}</span>${ICON.chev}</button>
      <div class="nav-sub${on ? " open" : ""}" id="sub-${x.grp}"><div>${x.kids.map((k) => kid(k, on)).join("")}</div></div>`;
  }).join("");
}
// 手机：点 Report / Team / Settings 从下面弹出小选单
function openNavPop(grp) {
  const x = navTree().find((n) => n.grp === grp); if (!x) return;
  let pop = $("#nav-pop");
  if (pop && !pop.hidden && pop.dataset.grp === grp) return closeNavPop();
  if (!pop) { pop = document.createElement("div"); pop.id = "nav-pop"; pop.className = "nav-pop"; pop.setAttribute("role", "menu"); document.body.append(pop); }
  pop.dataset.grp = grp;
  pop.innerHTML = `<div class="nav-pop-h">${t("nav_" + grp)}</div>${x.kids.map((k) => `<button class="nav-btn" role="menuitem" ${SET_SECS.includes(k) ? `data-set="${k}"` : `data-nav="${k}"`} ${k === state.page ? 'aria-current="page"' : ""}><span class="t">${t("nav_" + k)}</span></button>`).join("")}`;
  pop.hidden = false; document.body.classList.add("nav-pop-on");
  $$("[data-grp]").forEach((b) => b.classList.toggle("popped", b.dataset.grp === grp));
  pop.querySelector("button")?.focus();
}
function closeNavPop() {
  const pop = $("#nav-pop"); if (pop) pop.hidden = true;
  document.body.classList.remove("nav-pop-on"); $$("[data-grp]").forEach((b) => b.classList.remove("popped"));
}
document.addEventListener("click", (e) => {
  const pop = $("#nav-pop"); if (!pop || pop.hidden) return;
  const b = e.target.closest("#nav-pop [data-nav], #nav-pop [data-set]");
  if (b) { closeNavPop(); if (b.dataset.nav) go(b.dataset.nav); else { chime("gear"); openSettings(b.dataset.set); } return; }
  if (!e.target.closest("#nav-pop") && !e.target.closest("[data-grp]")) closeNavPop();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#nav-pop") && !$("#nav-pop").hidden) closeNavPop(); });
function renderApp() {
  const items = navItems();
  if (!items.some((x) => x.id === state.page)) state.page = "calendar";
  const want = PAGE_ALIAS[location.hash.slice(1)] || location.hash.slice(1);
  if (items.some((x) => x.id === want)) state.page = want;
  const cal = state.cals.find((c) => String(c.id) === SESSION.cal);
  $("#root").innerHTML = `<div class="app">
    <aside class="side">
      <div class="logo">${LOGO_RINGS}<div><div class="logo-name">THE LEGEND WEDDING</div>${cal?.name && cal.name.trim().toLowerCase() !== "the legend wedding" ? `<div class="logo-cal">${esc(cal.name)}</div>` : ""}</div></div>
      <nav class="nav-group nav-tree" id="nav" aria-label="Menu">${navHtml()}</nav>
      <div class="side-foot"><div class="me-chip">${avatar(state.me.emoji, state.me.color, "sm", state.me.avatar)}<span>${esc(state.me.name)}</span></div></div>
    </aside>
    <div class="main" id="main"></div></div>`;
  $(".side").addEventListener("click", (e) => {
    const side = $(".side");
    // 触控屏的电脑版（例如手机开「桌面版网站」）：点 logo 打开 / 收起侧栏
    if (e.target.closest(".logo")) { side.classList.toggle("open"); return; }
    const g = e.target.closest("[data-grp]");
    if (g) {
      if (isPhoneNav()) return openNavPop(g.dataset.grp);
      // 电脑：只展开 / 收起，不换页
      const id = g.dataset.grp; if (navOpen.has(id)) navOpen.delete(id); else navOpen.add(id);
      store.set("nav_open", JSON.stringify([...navOpen]));
      g.setAttribute("aria-expanded", String(navOpen.has(id)));
      const sub = $("#sub-" + id); sub.classList.toggle("open", navOpen.has(id));
      $$(".nav-kid", sub).forEach((k) => (navOpen.has(id) ? k.removeAttribute("tabindex") : k.setAttribute("tabindex", "-1")));
      return;
    }
    const sb = e.target.closest("[data-set]"); if (sb) { side.classList.remove("open"); chime("gear"); openSettings(sb.dataset.set); return; }
    const b = e.target.closest("[data-nav]"); if (b) { b.blur(); side.classList.remove("open"); go(b.dataset.nav); }
  });
  document.addEventListener("click", (e) => { const side = $(".side"); if (side?.classList.contains("open") && !e.target.closest(".side")) side.classList.remove("open"); });
  renderPage();
  if (helloNext) { helloNext = false; welcome({ ...state.me, photo: state.me.avatar }, false); }
}
window.appGo = (page) => go(page);
function go(page) {
  page = PAGE_ALIAS[page] || page;
  chime(page);
  state.page = page; document.body.classList.remove("scroll-hide");
  try { history.replaceState(null, "", "#" + page); } catch {}
  $$(".nav-btn").forEach((b) => (b.dataset.nav === page ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  $$("[data-grp]").forEach((b) => b.classList.toggle("here", !!$(`#sub-${b.dataset.grp} [data-nav="${page}"]`)));
  renderPage();
  window.scrollTo({ top: 0 });
}
const CAL_COLORS = ["#2563eb", "#33b679", "#e67c73", "#8e24aa", "#f6bf26", "#039be5", "#f97316", "#ec4899"];
const calColor = (c) => c?.color || CAL_COLORS[0];
function topBar(title, controls = "") {
  const cur = state.cals.find((c) => String(c.id) === SESSION.cal);
  const sw = cur ? `<button class="cal-sw" id="cal-sw" aria-haspopup="dialog"><span class="cal-dot" style="--c:${esc(calColor(cur))}"></span><span class="cal-sw-n">${esc(cur.name)}</span><span aria-hidden="true">▾</span></button>` : "";
  return `<header class="top"><div class="top-title"><h1>${esc(title)}</h1>${sw}</div><div class="controls">${controls}
    <button class="icon-btn" id="bell" aria-label="${t("notifications")}" title="${t("notifications")}">${ICON.bell}<span class="dot" id="bell-dot" ${state.notes.unread ? "" : "hidden"}>${state.notes.unread}</span></button></div></header>`;
}
function renderPage() {
  if (SESSION.frozen) return;
  const main = $("#main");
  const p = state.page;
  if (["photo", "sales", "rates"].includes(p)) {
    main.innerHTML = `<section class="frame-page"><div class="frame-sk" id="frame-sk">
        <div class="row" style="justify-content:space-between">${sk("", "width:220px;height:34px")}${sk("", "width:300px;height:40px")}</div>
        ${sk("", "width:min(520px,80%);height:46px")}
        <div class="sk-grid3">${sk("sk-card")}${sk("sk-card", "animation-delay:.1s")}${sk("sk-card", "animation-delay:.2s")}</div>
        <div class="sk-grid2">${sk("sk-card tall", "animation-delay:.15s")}${sk("sk-card tall", "animation-delay:.25s")}</div>
      </div><iframe title="${t("nav_" + p)}" src="dashboard.html?embed=1&page=${p}&lang=${lang}&tour=${(state.me.tours_seen || []).includes(p) ? 0 : 1}&v=324"></iframe></section>`;
    const hide = () => { const s = $("#frame-sk"); if (s) { s.classList.add("gone"); setTimeout(() => s.remove(), 400); } };
    const onMsg = (e) => { if (fromReports(e) && e.data === "dash-ready") { hide(); window.removeEventListener("message", onMsg); } };
    window.addEventListener("message", onMsg);
    setTimeout(hide, 10000);
    return;
  }
  if (p === "calendar") return renderCalendar();
  if (["member", "label", "access"].includes(p)) return renderPeople(p);
  if (p === "activity") return renderActivity();
}
document.addEventListener("click", (e) => { if (e.target.closest("#bell")) openBell(); if (e.target.closest("#cal-sw")) openCalSwitch(); });
// ---------------- 我的日历：切换 / 新建 ----------------
async function useCalendar(id) {
  // 先读到那个日历的设定才换：读不到（离线、已经被移出）就留在原本的，画面和要存进的日历永远一样
  let cfg;
  try { cfg = await api("/api/config", { cal: String(id) }); if (String(cfg.calendarId) !== String(id)) throw new Error(t("cal_gone")); }
  catch (e) { return fail(e); }
  setCal(id); state.config = cfg; sIdx = null; calPeople = null;
  state.me = await api("/api/auth/me").catch(() => state.me);
  state.cursor = null; renderApp();
}
function openCalSwitch() {
  const roleOf = (c) => t({ owner: "role_owner", editor: "editor", viewer: "viewer" }[c.role] || "editor");
  let color = CAL_COLORS[1];
  const list = () => showDlg("#dlg2", `<div class="dlg cal-dlg">
    <div class="dlg-head"><h2>${t("my_cals")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="list" id="cal-list">${state.cals.map((c) => `<button type="button" class="cal-opt" data-cal="${c.id}" ${String(c.id) === SESSION.cal ? 'aria-current="true"' : ""}>
      <span class="cal-dot" style="--c:${esc(calColor(c))}"></span><b class="grow">${esc(c.name)}</b><span class="tag role-${c.role === "owner" ? "owner" : c.role === "viewer" ? "viewer" : "editor"}">${roleOf(c)}</span></button>`).join("")}</div>
      <button type="button" class="btn ghost" id="cal-new">${ICON.plus}${t("new_cal")}</button></div></div>`, (d) => {
    $("#cal-list", d).onclick = async (e) => { const b = e.target.closest("[data-cal]"); if (!b) return; d.close(); if (b.dataset.cal !== SESSION.cal) await useCalendar(b.dataset.cal); };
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
  if (!fromReports(e)) return;
  // Reports 打开时来要登录身份：只给我们自己放进来的那个视窗
  if (e.data?.type === "dash-hello") return e.source.postMessage({ type: "dash-session", uid: SESSION.uid, token: SESSION.token, cal: SESSION.cal }, location.origin);
  if (e.data?.type === "dash-401") return void api("/api/auth/me").catch(() => {}); // 由主画面确认登录还有没有效
  if (e.data?.type !== "open-event") return;
  dlgBack = () => {}; // 从 Reports 打开：详情有「返回」，关掉就回到 Reports
  await openDetail(Number(e.data.id));
  $("#dlg").addEventListener("close", () => { try { document.querySelector(".frame-page iframe")?.contentWindow?.TheLegendDashboard?.reload?.(); } catch {} }, { once: true });
});

// 往上滑（看下面）→ 底部分页和右下「+」收起来；往下滑或回到顶 → 出来
(() => {
  const last = new WeakMap();
  const setHide = (on) => document.body.classList.toggle("scroll-hide", on);
  document.addEventListener("scroll", (e) => {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (!el || el.closest?.("dialog")) return;
    const y = el.scrollTop, prev = last.get(el) ?? y; last.set(el, y);
    if (y < 40) return setHide(false);
    if (y - prev > 8) setHide(true); else if (prev - y > 8) setHide(false);
  }, { capture: true, passive: true });
  window.addEventListener("hashchange", () => setHide(false));
})();
