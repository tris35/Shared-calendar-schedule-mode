// boot.js — 启动 · Start-up
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 启动 ----------------
async function boot() {
  if (SESSION.frozen) return;
  const qs = new URLSearchParams(location.search);
  if (qs.get("join")) store.set("join", qs.get("join"));
  if (qs.get("google_error")) setTimeout(() => toast(qs.get("google_error"), true), 600);
  const googleOk = qs.get("google") === "ok";
  const openEv = /^\d+$/.test(qs.get("ev") || "") ? qs.get("ev") : null;
  if ([...qs.keys()].length) history.replaceState(null, "", location.pathname + location.hash);
  if (!SESSION.token) sessionStart(store.get("token")); // 这个分页从现在起固定用这个帐号
  if (!token()) { let m = ""; try { m = sessionStorage.getItem("auth-msg") || ""; sessionStorage.removeItem("auth-msg"); } catch {} return renderAuth(m === "signup_again" ? "signup" : "login", m ? t(m) : ""); }
  // 打开 App：用帐号上次打开的日历（在别的手机 / 电脑换过的也跟着），网址指定的除外（Google 连接完成 → 回到刚连接的那个日历）
  SESSION.cal = /^\d+$/.test(qs.get("cal") || "") ? qs.get("cal") : null;
  try { state.me = await api("/api/auth/me"); } catch { return; }
  if (state.me.id !== SESSION.uid) return freezeTab();
  if (state.me.lang && LANGS[state.me.lang] && state.me.lang !== lang) { lang = state.me.lang; store.set("lang", lang); }
  const cals = await api("/api/calendars").catch(() => ({ calendars: [] }));
  state.cals = cals.calendars || [];
  if (!state.me.onboarded || !state.cals.length) return renderOnboarding();
  setCal(state.cals.some((c) => String(c.id) === SESSION.cal) ? SESSION.cal : cals.current || state.cals[0].id);
  // 已登录的人打开邀请连结 → 问要不要加入
  const pendingJoin = store.get("join");
  if (pendingJoin) { store.set("join", null); await askJoin(pendingJoin); }
  await loadConfig();
  renderApp();
  if (googleOk) openSettings("general"); else if (location.hash === "#settings") openSettings();
  // 从通知打开：直接打开那个活动
  if (openEv) setTimeout(() => openDetail(Number(openEv)), 300);
  startLoops();
  startPush(); startNative(); startServiceCheck(); startFeedback(); startQueue();
}
async function loadConfig() { state.config = await api("/api/config"); }
async function askJoin(tok) {
  try {
    const inv = await api(`/api/join/${encodeURIComponent(tok)}`);
    if (confirm(t("join_cal_q", { name: inv.calendar }).replace(/&[a-z#0-9]+;/g, (m) => ({ "&quot;": '"', "&#39;": "'", "&amp;": "&", "&lt;": "<", "&gt;": ">" }[m] || m)))) {
      const r = await api("/api/join", { method: "POST", body: { token: tok } });
      setCal(r.id); chime("ok");
    }
  } catch (e) { fail(e); }
}
