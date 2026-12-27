// api.js — 后台连线、读取中提示、离线查看与离线修改 · Server calls, loading pill, offline cache and offline queue
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 后台 ----------------
const token = () => store.get("token") || "";
// ---------------- 读取中提示：顶部小胶囊 + 三颗弹跳的小球（咚咚咚） ----------------
const busy = { n: 0, sync: 0, timer: null, el: null };
function busyDraw() {
  if (!busy.el) {
    busy.el = document.createElement("div");
    busy.el.className = "busy-pill"; busy.el.setAttribute("role", "status"); busy.el.setAttribute("aria-live", "polite");
    busy.el.innerHTML = '<span class="dong" aria-hidden="true"><i></i><i></i><i></i></span><b></b>';
    document.body.append(busy.el);
  }
  busy.el.querySelector("b").textContent = busy.sync ? t("syncing") : t("loading");
  busy.el.classList.add("on");
}
function busyStart(sync) {
  busy.n++; if (sync) busy.sync++;
  if (busy.el?.classList.contains("on")) return busyDraw();
  clearTimeout(busy.timer); busy.timer = setTimeout(() => { if (busy.n) busyDraw(); }, 300); // 很快的就不显示
}
function busyEnd(sync) {
  busy.n = Math.max(0, busy.n - 1); if (sync) busy.sync = Math.max(0, busy.sync - 1);
  if (busy.n) { if (busy.el?.classList.contains("on")) busyDraw(); return; }
  clearTimeout(busy.timer); busy.el?.classList.remove("on");
}
let sIdx = null; // 搜索索引（这个日历的全部活动）；有修改就重读
async function api(path, opts = {}) {
  if ((opts.method || "GET") !== "GET") sIdx = null;
  const isSync = /^\/api\/google\/(pull|push|sync)/.test(path), quiet = /^\/api\/(activity\/unread|notifications)/.test(path);
  if (!quiet) busyStart(isSync);
  try { return await apiRaw(path, opts); } finally { if (!quiet) busyEnd(isSync); }
}
// ---------------- 离线查看：在线时把读到的资料存一份在这台装置；离线时拿出来看（不能修改） ----------------
const DATA_CACHE = "tlw-data-v1";
const cacheKey = (path) => `${location.origin}/__data/${/^\/api\/(auth\/me|calendars)$/.test(path) ? "all" : store.get("cal") || "-"}${path}`; // 帐号资料、日历清单不分日历
async function cachePut(path, data) { try { const c = await caches.open(DATA_CACHE); await c.put(cacheKey(path), new Response(JSON.stringify({ at: Date.now(), data }), { headers: { "Content-Type": "application/json" } })); } catch {} }
async function cacheGet(path) { try { const r = await (await caches.open(DATA_CACHE)).match(cacheKey(path)); return r ? await r.json() : null; } catch { return null; } }
async function clearDataCache() { try { await caches.delete(DATA_CACHE); } catch {} }
const offline = { on: false, at: 0, el: null, small: false, maint: false };
function offlineOn(at, maint = offline.maint) {
  offline.at = Math.min(offline.at || at, at); const was = offline.on && offline.maint === maint; offline.on = true; offline.maint = maint;
  if (maint) maintRetry();
  if (!offline.el) { offline.el = document.createElement("div"); offline.el.className = "off-card"; offline.el.setAttribute("role", "alert"); document.body.append(offline.el); }
  const time = new Date(offline.at).toLocaleString(loc(), { timeZone: tz(), dateStyle: "medium", timeStyle: "short" });
  offline.el.classList.toggle("small", offline.small);
  offline.el.innerHTML = offline.small
    ? `<span class="off-dot"></span>${t(offline.maint ? "maint_pill" : "offline_pill")}${oqCount ? ` · ${t("offline_pending", { n: oqCount })}` : ""}`
    : `${offline.maint ? `<div class="off-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></div>` : `<div class="off-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2 8.8a15 15 0 0 1 4.2-2.6M9.8 5.2A15 15 0 0 1 22 8.8M5 12.6a10 10 0 0 1 3.9-2.2M15.5 10.4A10 10 0 0 1 19 12.6M8.5 16.1a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/></svg></div>`}<b>${t(offline.maint ? "maint_title" : "offline_title")}</b><p>${t(offline.maint ? "maint_text" : "offline_text", { time })}</p><button type="button" class="btn sm" id="off-ok">${t("got_it")}</button>`;
  offline.el.querySelector("#off-ok")?.addEventListener("click", () => { offline.small = true; offlineOn(offline.at); });
  offline.el.onclick = (e) => { if (offline.small && e.isTrusted) { offline.small = false; offlineOn(offline.at); } };
  if (!was) chime("bad");
}
function offlineOff() {
  if (!offline.on) return;
  offline.on = false; offline.at = 0; offline.small = false; offline.maint = false; offline.el?.remove(); offline.el = null;
  toast(t("back_online")); chime("ok");
  if (state.me) renderPage();
}
// 维修中（有网络，但伺服器连不上）：每 30 秒再试一次，好了就自动恢复
let maintTimer = 0;
function maintRetry() {
  if (maintTimer) return;
  maintTimer = setInterval(() => {
    if (!offline.on || !offline.maint) { clearInterval(maintTimer); maintTimer = 0; return; }
    apiNet("/api/health").then(() => { clearInterval(maintTimer); maintTimer = 0; if (offline.on) offlineOff(); if (oqCount) flushQueue(); }).catch(() => {});
  }, 30_000);
}
// 连不上伺服器时，分辨是「这台装置没网络」还是「伺服器维修中」：能打开网站本身 = 有网络
async function serverDown(e) {
  if (e?.maint) return true;
  if (!navigator.onLine) return false;
  try { const r = await fetch(`${location.pathname.replace(/[^/]*$/, "")}manifest.json?ping=${Date.now()}`, { cache: "no-store" }); return r.ok; } catch { return false; }
}
window.addEventListener("online", () => { if (offline.on) api("/api/auth/me").then(() => offlineOff()).catch(() => {}); });
window.addEventListener("message", (e) => { if (e.origin === location.origin && e.data?.type === "offline") offlineOn(e.data.at || Date.now()); });
const NO_CACHE = /^\/api\/(auth\/(login|signup|forgot|reset)|photos\/|admin\/backup)/;
// ---------------- 离线修改：先排队存在这台装置（IndexedDB，照片也可以），有网络后按顺序自动上传 ----------------
const OQ_OK = /^\/api\/(events(\/-?\d+(\/posts)?)?|comments\/\d+|photos\/\d+)$/; // 离线可以做的：活动新增 / 修改 / 删除、留言、照片
function oqDb() {
  return new Promise((res, rej) => { const r = indexedDB.open("tlw-offline", 1); r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "id", autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function oqTx(mode, fn) { const db = await oqDb(); return new Promise((res, rej) => { const tx = db.transaction("q", mode); const st = tx.objectStore("q"); const out = fn(st); tx.oncomplete = () => res(out?.result ?? out); tx.onerror = () => rej(tx.error); }); }
const oqAll = async () => { try { return (await oqTx("readonly", (s) => s.getAll())) || []; } catch { return []; } };
const oqAdd = (op) => oqTx("readwrite", (s) => s.add(op));
const oqDel = (id) => oqTx("readwrite", (s) => s.delete(id));
let oqCount = 0;
oqAll().then((l) => { oqCount = l.length; if (oqCount && navigator.onLine) setTimeout(flushQueue, 3000); });
const tmpMap = () => { try { return JSON.parse(store.get("tlw-tmpmap") || "{}"); } catch { return {}; } };
const fixPath = (p, m) => p.replace(/\/api\/events\/(-\d+)/, (x, id) => (m[id] ? `/api/events/${m[id]}` : x));
// 离线时：把排队中的修改套在资料上，画面马上看得到
async function overlay(path, data) {
  if (!oqCount) return data;
  const ops = await oqAll(); if (!ops.length) return data;
  const labOf = (id) => (state.config?.labelList || []).find((l) => l.id === id);
  const apply = (ev, b) => { Object.assign(ev, b); if ("label_id" in b) { const l = labOf(b.label_id); ev.label = l ? l.color : null; } ev._pending = true; return ev; };
  const created = (op) => apply({ id: op.tmp, title: "", start: op.body.start, end: null, all_day: 0, notes: "", calendar_id: Number(store.get("cal")) || null, feed: [] }, { ...op.body, all_day: op.body.all_day ? 1 : 0 });
  const list = /^\/api\/events(\?|$)/.test(path), one = /^\/api\/events\/(-?\d+)$/.exec(path);
  if (list && Array.isArray(data)) {
    let out = data.slice();
    const u = new URL(path, location.origin), from = u.searchParams.get("from"), to = u.searchParams.get("to");
    for (const op of ops) {
      const m = /^\/api\/events(?:\/(-?\d+))?$/.exec(op.path); if (!m) continue;
      if (op.method === "POST" && !m[1]) { const ev = created(op); if ((!from || ev.start >= from) && (!to || ev.start < to)) out.push(ev); }
      else if (op.method === "PATCH") { const ev = out.find((x) => String(x.id) === m[1]); if (ev) apply(ev, op.body); }
      else if (op.method === "DELETE") out = out.filter((x) => String(x.id) !== m[1]);
    }
    return out.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  }
  if (one) {
    let ev = data ? { ...data, feed: [...(data.feed || [])] } : null;
    for (const op of ops) {
      if (op.method === "POST" && op.path === "/api/events" && String(op.tmp) === one[1]) ev = created(op);
      if (!ev || op.path.replace(/\/posts$/, "") !== `/api/events/${one[1]}`) continue;
      if (op.method === "PATCH") apply(ev, op.body);
      if (op.method === "POST" && op.path.endsWith("/posts")) {
        const text = (op.form || []).find((x) => x.k === "text")?.v || "", pics = (op.form || []).filter((x) => x.k === "photos");
        if (text) ev.feed.push({ type: "comment", id: `local-${op.id}`, body: text, author: state.me?.name, created_at: new Date(op.at).toISOString(), _pending: true });
        pics.forEach((p, i) => ev.feed.push({ type: "photo", id: URL.createObjectURL(p.v), caption: "", author: state.me?.name, created_at: new Date(op.at).toISOString(), _pending: true }));
      }
    }
    return ev;
  }
  return data;
}
async function apiRaw(path, opts = {}) {
  const method = opts.method || "GET";
  try {
    const data = await apiNet(path, opts);
    if (method === "GET" && !NO_CACHE.test(path)) cachePut(path, data);
    if (offline.on) offlineOff();
    if (oqCount) setTimeout(flushQueue, 50); // 有网络了 → 把排队的修改送出去
    return method === "GET" ? overlay(path, data) : data;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e; // 不是网络问题（例如密码错）→ 照常显示
    const down = await serverDown(e);
    if (method !== "GET") {
      offlineOn(Date.now(), down);
      if (!OQ_OK.test(path)) throw new Error(t(down ? "maint_noedit" : "offline_noedit"));
      return queueWrite(path, opts);
    }
    const c = await cacheGet(path);
    const tmp = /^\/api\/events\/-\d+$/.test(path); // 离线新增的活动（还没有真正的编号）
    if (!c && !tmp) { offlineOn(Date.now(), down); throw new Error(t(down ? "maint_nodata" : "offline_nodata")); }
    offlineOn(c?.at || Date.now(), down);
    return overlay(path, c?.data ?? null);
  }
}
// 离线时的修改 → 排队；回传画面要的资料
async function queueWrite(path, opts) {
  const op = { path, method: opts.method, at: Date.now() };
  if (opts.body instanceof FormData) op.form = [...opts.body.entries()].map(([k, v]) => ({ k, v }));
  else if (opts.body) op.body = opts.body;
  if (op.method === "POST" && path === "/api/events") op.tmp = -Date.now();
  const one = /^\/api\/events\/(\d+)$/.exec(path);
  if (one && op.method === "PATCH") { const c = await cacheGet(path); op.base = c?.data || null; } // 记下离线前的样子，之后用来检查别人有没有同时改
  if (one) { const c = await cacheGet(path); op.title = c?.data?.title || ""; }
  await oqAdd(op); oqCount++;
  offlineOn(offline.at || Date.now());
  if (op.tmp) return overlay(`/api/events/${op.tmp}`, null);
  if (/\/posts$/.test(path)) return overlay(path.replace(/\/posts$/, ""), (await cacheGet(path.replace(/\/posts$/, "")))?.data ?? null);
  if (one && op.method === "PATCH") return overlay(path, (await cacheGet(path))?.data ?? null);
  return { ok: true, queued: true };
}
// 有网络后：按顺序送出；别人同时改过的、已经被删掉的 → 最后列出来给你看
let flushing = false;
async function flushQueue() {
  if (flushing || !token()) return; flushing = true;
  const ops = await oqAll(), map = tmpMap(), issues = [];
  let done = 0;
  try {
    for (const op of ops) {
      const path = fixPath(op.path, map);
      if (/\/api\/events\/-\d+/.test(path)) { await oqDel(op.id); continue; } // 离线新增后没有成功建立 → 跳过
      try {
        if (op.method === "PATCH" && op.base) {
          const cur = await apiNet(path).catch((e) => { if (e instanceof TypeError) throw e; return null; });
          const keys = ["title", "start", "end", "notes", "label", "template_id", "brand", "person_id"];
          if (cur && keys.some((k) => String(cur[k] ?? "") !== String(op.base[k] ?? ""))) issues.push(t("sync_changed", { n: op.title || cur.title }));
        }
        let body = op.body;
        if (op.form) { body = new FormData(); op.form.forEach(({ k, v }) => (v instanceof Blob ? body.append(k, v, "photo.jpg") : body.append(k, v))); }
        const res = await apiNet(path, { method: op.method, body });
        if (op.tmp && res?.id) { map[op.tmp] = res.id; store.set("tlw-tmpmap", JSON.stringify(map)); }
      } catch (e) {
        if (e instanceof TypeError) break; // 又没网络了 → 下次再送
        issues.push(e.status === 404 ? t("sync_gone", { n: op.title || "—" }) : t("sync_failed", { n: op.title || op.body?.title || "—", e: e.message }));
      }
      await oqDel(op.id); oqCount = Math.max(0, oqCount - 1); done++;
    }
  } finally { flushing = false; }
  if (!done) return;
  toast(t("synced_n", { n: done })); chime("ok");
  if (offline.on && !oqCount) offlineOff(); else if (state.me) renderPage();
  if (issues.length) confirmBox({ title: t("sync_issues"), text: issues.join("\n"), ok: t("got_it"), danger: false });
}
async function apiNet(path, opts = {}) {
  const headers = { "x-lang": lang, ...(token() ? { Authorization: `Bearer ${token()}` } : {}), ...(store.get("cal") ? { "x-cal": store.get("cal") } : {}) };
  let body = opts.body;
  if (body && !(body instanceof FormData)) { headers["Content-Type"] = "application/json"; body = JSON.stringify(body); }
  const res = await fetch(API_BASE + path, { method: opts.method || "GET", headers, body });
  if ([502, 503, 504, 546].includes(res.status)) throw Object.assign(new TypeError(`Error ${res.status}`), { maint: true }); // 伺服器停了 / 维修中
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/^\/api\/auth\/(login|signup|reset|forgot)/.test(path)) { store.set("token", null); clearDataCache(); boot(); throw new Error(data.error || "401"); }
  if (!res.ok) { const e = new Error(data.error || `Error ${res.status}`); e.status = res.status; throw e; }
  return data;
}
const photoUrl = (id) => (String(id).startsWith("blob:") ? id : ""); // 照片网址由服务器给（f.url，不含登录钥匙）；离线新增的照片用这台装置上的档案

// ---------------- 服务状态通知：Supabase / Cloudflare / GitHub 有问题或正在维修（伺服器每 15 分钟检查一次） ----------------
async function checkServices() {
  let h; try { h = await apiNet("/api/health"); } catch { return; }
  const seen = JSON.parse(store.get("tlw-health-seen") || "[]");
  const p = (h.problems || []).find((x) => !seen.includes(x.id));
  document.querySelector(".svc-note")?.remove();
  if (!p) return;
  const el = document.createElement("div");
  el.className = "svc-note"; el.setAttribute("role", "status");
  el.innerHTML = `<span class="off-dot"></span><span class="grow">${esc(t(p.impact === "maintenance" ? "health_maint" : "health_issue", { svc: p.svc }))}</span><button type="button" class="btn sm">${t("got_it")}</button>`;
  el.querySelector("button").onclick = () => { store.set("tlw-health-seen", JSON.stringify([...seen, p.id].slice(-30))); el.remove(); checkServices(); };
  document.body.append(el);
}
function startServiceCheck() { checkServices(); if (!startServiceCheck.t) startServiceCheck.t = setInterval(checkServices, 15 * 60_000); }
