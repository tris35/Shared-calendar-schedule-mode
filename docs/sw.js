// Service worker: makes the site installable as an app.
// Network-first for the page files (always shows the newest design when online);
// falls back to the saved copy when offline. API, photos and calendar feeds are never cached.
const CACHE = "the-legend-v326";
// 相对路径：网站放在子资料夹（例如 GitHub Pages 的 /Shared-calendar/）也能用
const SHELL = ["./", "index.html", "css/v2.css", "js/search-bridge.js", "js/utils.js", "js/i18n.js", "js/time.js", "js/api.js", "js/ui-effects.js", "js/state.js", "js/boot.js", "js/auth.js", "js/onboarding.js", "js/app-shell.js", "js/calendar.js", "js/day-timeline.js", "js/trash.js", "js/event-search.js", "js/dialogs.js", "js/event-form.js", "js/event-detail.js", "js/people.js", "js/activity.js", "js/settings.js", "js/notifications.js", "js/feedback.js", "js/main.js", "js/search.js", "vendor/pinyin-pro.js", "js/theme.js", "dashboard.html", "js/dashboard/dash-head.js", "js/dashboard/dashboard.js", "js/config.js", "manifest.json", "icons/icon-192.png", "icons/favicon-64.png", "icons/logo-mark.png", "icons/logo-full.jpg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && !k.startsWith("tlw-data-v2:") && k !== "tlw-flags").map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/api/") || url.searchParams.has("ping")) return; // live data / network check: always from the server
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))),
  );
});

// 手机通知：活动提醒
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: e.data ? e.data.text() : "" }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || "The Legend", {
      body: d.body || "", tag: d.tag, renotify: true, icon: "icons/icon-192.png", badge: "icons/favicon-64.png", data: { url: d.url || "./" },
    }),
    d.ts ? pushAck(d.ts) : null,
  ]).catch(() => {}));
});
// 收到通知 → 告诉伺服器（伺服器用自己的时间算迟到几秒）；迟到 2 分钟以上 = 被手机省电扣住了 → 记下来，App 打开时教用户设定
// 后端网址跟网页一样，从 js/config.js 读（那个档案写的是 window.APP_CONFIG）
let API_BASE = "";
try { const w = {}; self.window = w; importScripts("js/config.js"); API_BASE = String(w.APP_CONFIG?.apiBase || "").replace(/\/$/, ""); } catch {} finally { delete self.window; }
async function pushAck(ts) {
  const sub = await self.registration.pushManager.getSubscription();
  if (!sub || !API_BASE) return;
  const r = await fetch(`${API_BASE}/api/push/ack`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint, ts }) })
    .then((x) => x.json()).catch(() => null);
  const late = r ? r.late : Date.now() - ts > 120_000;
  if (!late) return;
  const delay = r?.delay ?? Math.round((Date.now() - ts) / 1000);
  await caches.open("tlw-flags").then((c) => c.put("push-late", new Response(JSON.stringify({ delay, at: Date.now() }))));
  for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) c.postMessage({ type: "push-late", delay });
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => c.url.startsWith(self.registration.scope));
    if (w) return w.navigate(url).then((c) => (c || w).focus()).catch(() => w.focus());
    return self.clients.openWindow(url);
  }));
});
