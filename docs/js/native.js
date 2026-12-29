// Android App（APK）里才会用到：提醒存在手机里，时间到由手机自己的闹钟响（锁屏、没网络也会响）
// 网页版（Chrome、iPhone）完全不受影响：没有 Capacitor 就什么都不做
const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const Native = isNative() ? (window.Capacitor.registerPlugin ? window.Capacitor.registerPlugin("Reminders") : window.Capacitor.Plugins.Reminders) : null;

/** 把登录资料交给手机，手机马上（之后每 15 分钟）拿接下来 14 天的提醒排好 */
async function nativeSync() {
  if (!Native || !state.me) return;
  const token = SESSION.token; // 这个画面自己的登录（不读共用的钥匙）
  if (token) await Native.sync({ apiBase: API_BASE, token, lang }).catch(() => {});
}
let syncTimer = 0;
const nativeSyncSoon = () => { clearTimeout(syncTimer); syncTimer = setTimeout(nativeSync, 2000); };

/** 通知、后台运行、准时闹钟：缺哪个就请用户允许（每 3 天最多问一次） */
async function nativeSetup(force = false) {
  if (!Native) return;
  let s = await Native.status().catch(() => null);
  if (!s) return;
  if (!force && (s.notifications && s.battery && s.exact)) return;
  if (!force && Date.now() - Number(store.get("native_asked_at") || 0) < 3 * 86400_000) return;
  store.set("native_asked_at", String(Date.now()));
  if (!s.notifications) s = await Native.askNotifications().catch(() => s);
  if (!s.battery && (await confirmBox({ title: t("nat_title"), text: t("nat_battery"), ok: t("nat_go"), no: t("later"), danger: false }))) await Native.askBattery().catch(() => {});
  if (!s.exact && (await confirmBox({ title: t("nat_title"), text: t("nat_exact"), ok: t("nat_go"), no: t("later"), danger: false }))) await Native.askExact().catch(() => {});
}

/** 设置里的状态：已开启、几个提醒已排好；ok = 通知、后台、闹钟都允许了 */
async function nativeStatus() {
  const s = Native ? await Native.status().catch(() => null) : null;
  if (!s) return { ok: false, text: "" };
  const ok = !!(s.notifications && s.battery && s.exact);
  return { ok, text: ok ? t("nat_ok", { n: s.scheduled }) : t("nat_bad") };
}
async function nativeTest() {
  if (!Native) return;
  await Native.testAlarm({ seconds: 60, title: t("nat_test_title"), body: "" });
  toast(t("nat_test_sent")); chime("ok");
}

function startNative() {
  if (!Native || !state.me) return;
  nativeSync();
  setTimeout(() => nativeSetup(), 1500);
  // 回到 App：再拿一次（别人改了活动）
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") nativeSyncSoon(); });
  // 自己改了活动 → 2 秒后更新手机里的提醒
  const orig = window.api;
  window.api = async (path, opts = {}) => {
    const r = await orig(path, opts);
    if (opts.method && opts.method !== "GET" && /^\/api\/(events|trash|calendars|join)/.test(String(path))) nativeSyncSoon();
    return r;
  };
  // 登出：取消手机里的全部提醒
  const origDrop = window.dropPush;
  window.dropPush = async () => { await Native.clear().catch(() => {}); return origDrop?.(); };
}
