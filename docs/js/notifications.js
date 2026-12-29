// notifications.js — 通知（弹出 + 声音） · Notifications (pop-ups and sound)
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 通知（弹出 + 声音） =================
function setActUnread(n) {
  state.actUnread = n;
  const c = $("#act-count"); if (c) { c.hidden = !n; c.textContent = n > 99 ? "99+" : n; }
}
async function pollNotes() {
  api("/api/activity/unread").then((r) => setActUnread(state.page === "activity" ? 0 : r.unread)).catch(() => {});
  try {
    const r = await api("/api/notifications");
    state.notes.items = r.items; state.notes.unread = r.unread;
    const dot = $("#bell-dot"); if (dot) { dot.hidden = !r.unread; dot.textContent = r.unread; }
    const fresh = r.items.filter((n) => !n.read_at && n.id > state.notes.seen);
    if (fresh.length) {
      state.notes.seen = Math.max(...fresh.map((n) => n.id)); store.set("notes-seen", String(state.notes.seen));
      fresh.slice(0, 3).reverse().forEach(popNote);
      chime(fresh.some((n) => n.kind === "sync_error" || n.kind === "storage") ? "bad" : "note");
    }
  } catch {}
}
const NOTE_ICON = { sync_error: "⚠️", admin_request: "🙋", storage: "📦", backup: "💾", transfer: "🔑" };
function popNote(n) {
  const el = document.createElement("div");
  const rid = reqIdOf(n);
  el.className = "pop" + (n.kind === "sync_error" || n.kind === "storage" ? " bad" : "");
  // 管理员申请：只有「批准」和「拒绝」，按了才会消失
  const acts = rid ? `<button class="btn sm" data-ok>${t("approve")}</button><button class="btn danger sm" data-no>${t("reject")}</button>`
    : `<button class="btn sm" data-open>${t("view")}</button><button class="btn ghost sm" data-x>${t("close")}</button>`;
  el.innerHTML = `<span style="font-size:22px">${NOTE_ICON[n.kind] || "🔔"}</span><div class="grow"><b>${n.kind === "sync_error" ? t("google") : n.kind === "storage" ? t("storage") : n.kind === "backup" ? t("backup") : n.kind === "transfer" ? t("note_transfer") : t("requests")}</b>${esc(n.body)}
    <div class="pop-acts">${acts}</div></div>`;
  el.onclick = async (e) => {
    const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]");
    if ((ok || no) && (await decide(rid, !!ok))) el.remove();
    if (e.target.closest("[data-open]")) { el.remove(); if (n.kind === "admin_request") go("access"); else openSettings(["sync_error", "storage", "backup"].includes(n.kind) ? "general" : "profile"); }
    if (e.target.closest("[data-x]")) el.remove();
  };
  $("#pops").append(el);
  if (!rid) setTimeout(() => el.remove(), 15000);
}
function openBell() {
  const items = state.notes.items;
  showDlg("#dlg", `<div class="dlg"><div class="dlg-head"><h2>${t("notifications")}</h2><button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body"><div class="bell-list">${items.length ? items.map((n) => `<div class="bell-item ${n.read_at ? "" : "unread"}">${NOTE_ICON[n.kind] || "🔔"} ${esc(n.body)}<span class="act-when" data-t="${esc(n.created_at)}">${esc(ago(n.created_at))}</span>
      ${!n.read_at && reqIdOf(n) && isTop() ? `<div class="pop-acts"><button class="btn sm" data-ok="${reqIdOf(n)}">${t("approve")}</button><button class="btn danger sm" data-no="${reqIdOf(n)}">${t("reject")}</button></div>` : ""}</div>`).join("") : `<p class="empty">${t("no_notes")}</p>`}</div></div></div>`,
  (d) => { d.querySelector(".bell-list").onclick = async (e) => {
    const b = e.target.closest("[data-ok],[data-no]"); if (!b) return;
    if (await decide(Number(b.dataset.ok || b.dataset.no), !!b.dataset.ok)) { clearPops(); d.close(); }
  }; });
  // 管理员申请要按「批准 / 拒绝」才算处理；其他通知打开就算已读
  if (items[0] && state.notes.unread && !items.some((n) => !n.read_at && reqIdOf(n))) api("/api/notifications/read", { method: "POST", body: { upTo: items[0].id } }).then(pollNotes).catch(() => {});
}

// ---------------- 手机通知（活动提醒） ----------------
// 支持：Android、装到主画面的 iPhone（iOS 16.4+）、电脑浏览器
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const b64uToBytes = (s) => { const b = atob((s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function pushSub(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) {
    const { key } = await api("/api/push/key");
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
  }
  return sub;
}
/** 开启：问「允许」→ 订阅 → 告诉伺服器 */
async function enablePush() {
  if (!pushSupported()) throw new Error(t("push_unsupported"));
  const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (perm !== "granted") throw new Error(t("push_blocked"));
  const sub = await pushSub(true);
  await api("/api/push/subscribe", { method: "POST", body: sub.toJSON() });
  store.set("push_off", null);
  return true;
}
async function disablePush() {
  const sub = pushSupported() ? await pushSub(false) : null;
  if (sub) { await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  store.set("push_off", "1");
}
/** 登出：这台装置不再收到这个帐号的提醒（不是关掉开关，下次登录会再开） */
async function dropPush() {
  try {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration() : null, sub = await reg?.pushManager.getSubscription(); if (!sub) return;
    if (navigator.onLine) await send("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint }, force: true }).catch(() => {});
    await sub.unsubscribe();
  } catch {}
}
async function pushIsOn() {
  if (!pushSupported() || Notification.permission !== "granted" || store.get("push_off")) return false;
  return !!(await pushSub(false).catch(() => null));
}
/**
 * 每次打开 App 检查提醒通知：
 * - 已经开了 → 再告诉伺服器一次（换了金钥或订阅过期也会补上）；上一个通知迟到了（被手机省电扣住）→ 教这台手机怎么设定
 * - 被关掉了（不允许通知）→ 每 3 天教一次怎么打开
 * - 还没开 → 每 3 天问一次要不要开
 */
const ASK_EVERY = 3 * 86400_000;
async function startPush() {
  if (!pushSupported() || !state.me) return;
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "push-late") showLate(e.data.delay); });
  if (Notification.permission === "granted" && !store.get("push_off")) {
    enablePush().catch(() => {});
    const flag = await caches.open("tlw-flags").then((c) => c.match("push-late")).then((r) => r?.json()).catch(() => null);
    if (flag && Date.now() - flag.at < 7 * 86400_000) setTimeout(() => showLate(flag.delay), 1500);
    return;
  }
  if (!(isInstalled() || PHONE()) || Date.now() - Number(store.get("push_asked_at") || 0) < ASK_EVERY) return;
  store.set("push_asked_at", String(Date.now()));
  setTimeout(() => (Notification.permission === "denied" ? pushSteps({ denied: true }) : askPush()), 1500);
}
async function askPush() {
  const ok = await confirmBox({ title: t("push_ask"), ok: t("push_on"), no: t("later"), danger: false });
  if (!ok) return;
  try { await enablePush(); toast(t("push_done")); chime("ok"); } catch (e) { fail(e); }
}
let lateShown = false;
function showLate(delay) {
  if (lateShown) return;
  lateShown = true;
  caches.open("tlw-flags").then((c) => c.delete("push-late")).catch(() => {});
  pushSteps({ lateMin: Math.max(3, Math.round(Number(delay || 0) / 60)) });
}
/** 认出手机品牌（认不出 → 其他 Android）；用户也可以自己选 */
async function phoneBrand() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iphone";
  if (!/Android/i.test(ua)) return "computer";
  let model = "";
  try { model = (await navigator.userAgentData?.getHighEntropyValues(["model"]))?.model || ""; } catch {}
  const m = `${model} ${ua}`;
  if (/\b(CPH\d|PH[A-Z]\d|RMX\d|OPPO|realme|OnePlus)/i.test(m)) return "oppo";
  if (/\b(SM-[A-Z]|Samsung)/i.test(m)) return "samsung";
  if (/\b(V2\d{3}|vivo|iQOO)/i.test(m)) return "vivo";
  if (/\b(Xiaomi|Redmi|POCO|Mi \d|M\d{4}[A-Z]|2\d{4}[0-9A-Z]{3,})/i.test(m)) return "xiaomi";
  if (/\b(HUAWEI|HONOR|[A-Z]{3}-[A-Z]{1,2}\d{1,2}\b)/.test(m)) return "huawei";
  return "android";
}
const BRAND_STEPS = { oppo: 3, xiaomi: 3, vivo: 2, huawei: 1, samsung: 1, android: 1, iphone: 1, computer: 1 };
function brandSteps(brand, denied) {
  const inst = isInstalled();
  const v = { apps: inst ? t("push_apps2") : "Chrome", app: inst ? "The Legend" : "Chrome" };
  const out = [];
  if (denied && brand !== "iphone") out.push(inst ? t("st_allow", { apps: "The Legend" }) : t("st_site"));
  for (let i = 1; i <= BRAND_STEPS[brand]; i++) out.push(t(`st_${brand}${i}`, v));
  return out;
}
/** 设定步骤视窗：迟到了 / 被关掉了 / 从设置打开 */
async function pushSteps({ lateMin = 0, denied = Notification.permission === "denied" } = {}) {
  let brand = await phoneBrand();
  const title = lateMin ? t("push_late_title") : denied ? t("push_denied_title") : t("push_fix_title");
  const draw = () => showDlg("#dlg2", `<div class="dlg push-dlg">
    <div class="dlg-head"><h2>${title}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      ${lateMin ? `<p class="push-late">${t("push_late_line", { min: lateMin })}</p>` : ""}
      <label class="push-brand"><span>${t("push_brand")}</span><select class="input" id="push-brand">${Object.keys(BRAND_STEPS).map((b) => `<option value="${b}"${b === brand ? " selected" : ""}>${t(`br_${b}`)}</option>`).join("")}</select></label>
      <ol class="push-steps">${brandSteps(brand, denied).map((x) => `<li>${x}</li>`).join("")}</ol>
    </div>
    <div class="dlg-foot">${denied ? "" : `<button type="button" class="btn ghost" id="push-test">${t("push_test")}</button>`}<button type="button" class="btn" data-close>${t("done")}</button></div>
  </div>`, (d) => {
    $("#push-brand", d).addEventListener("change", (e) => { brand = e.target.value; draw(); });
    $("#push-test", d)?.addEventListener("click", async (e) => { e.currentTarget.disabled = true; if (await sendTestPush()) d.close(); else e.currentTarget.disabled = false; });
  });
  draw();
}
/** 发测试通知：1 分钟后到（先锁屏等） */
async function sendTestPush() {
  try { await enablePush(); await api("/api/push/test", { method: "POST", body: {} }); toast(t("push_test_sent")); chime("ok"); return true; } catch (e) { fail(e); return false; }
}
