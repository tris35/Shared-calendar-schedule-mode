// api.js — 后台连线、读取中提示、离线查看与离线修改 · Server calls, loading pill, offline cache and offline queue
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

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
// ---------------- 这个分页的登录身份 ----------------
// 每个分页打开时固定一个帐号（uid + 钥匙）和一个日历，只放在记忆体。
// localStorage 是所有分页共用的：别的分页换了帐号，这个分页不会跟着换，而是停下来（freezeTab）。
const SESSION = { uid: null, token: "", ver: 0, cal: null, tab: Math.random().toString(36).slice(2), frozen: false, locked: false };
const token = () => (SESSION.frozen ? "" : SESSION.token);
const newKey = () => crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
/** 钥匙里写的帐号编号：只用来发现「换人了」，真正的身份由伺服器检查 */
function uidOf(tok) { try { const p = String(tok).split(".")[0].replace(/-/g, "+").replace(/_/g, "/"); const u = JSON.parse(atob(p + "===".slice((p.length + 3) % 4))).u; return Number.isInteger(u) ? u : null; } catch { return null; } }
function sessionStart(tok) { SESSION.token = tok || ""; SESSION.uid = uidOf(tok); SESSION.ver++; }
/** 换日历：只换这个分页；localStorage 的只给下次打开用 */
function setCal(id) { SESSION.cal = id == null ? null : String(id); store.set("cal", SESSION.cal); }
/** 只清掉自己的钥匙：localStorage 里已经是别人的（或新的）就不动 */
function clearOwnToken() { if (SESSION.token && store.get("token") === SESSION.token) { store.set("token", null); store.set("cal", null); } }
class FrozenError extends Error {}
/** 别的分页换了帐号 → 这个分页停下来：存好草稿、清掉画面，不再送出或接受任何东西 */
function freezeTab() {
  if (SESSION.frozen) return;
  try { if (typeof saveDraftNow === "function") saveDraftNow(); } catch {}
  SESSION.frozen = true; SESSION.ver++;
  try { stopLoops(); stopFeedback(); } catch {}
  clearTimeout(busy.timer); busy.el = null;
  document.body.innerHTML = `<div class="gate" id="frozen"><div class="gate-card" role="alert"><h2 style="margin:0;text-align:center">${t("tab_other_acct")}</h2><button type="button" class="btn" id="frozen-go">${t("reload")}</button></div></div>`;
  $("#frozen-go").onclick = () => location.reload();
  state.me = null; state.config = null; state.cals = []; state.events = []; state.untagged = []; state.notes.items = [];
}
const checkOwner = () => {
  const cur = store.get("token");
  if (!SESSION.frozen && SESSION.uid && cur && cur !== SESSION.token && uidOf(cur) !== SESSION.uid) freezeTab();
  if (SESSION.frozen) throw new FrozenError("frozen");
};
window.addEventListener("storage", (e) => {
  if ((e.key !== "token" && e.key !== null) || !SESSION.uid || SESSION.frozen) return;
  if (store.get("token")) { try { checkOwner(); } catch {} }
  else sessionEnded(false); // 同一个帐号在别的分页登出了
});
/** 登录已经失效：资料（队列、照片、草稿）都留着，回登录页 */
let ending = false;
async function sessionEnded(expired = true) {
  if (ending || SESSION.frozen) return; ending = true;
  try { if (typeof saveDraftNow === "function") saveDraftNow(); } catch {}
  const uid = SESSION.uid, half = state.me && !state.me.onboarded;
  await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, 10_000))]); // 正在送的先送完
  if (SESSION.frozen) return;
  if (expired) try { sessionStorage.setItem("auth-msg", half ? "signup_again" : "login_again"); } catch {}
  await clearDataCache(uid); clearOwnToken(); location.reload();
}
/** 401：同一个人换了新钥匙（例如改密码）→ 先向伺服器确认是同一个人才换；别人的 → 停下来；没有 → 登录失效 */
let renewing = null;
async function renewToken(old) {
  if (SESSION.token !== old) return true; // 已经换好了
  checkOwner();
  const cur = store.get("token");
  if (cur && cur !== old) {
    renewing ||= (async () => {
      const me = await send("/api/auth/me", { tok: cur }).catch((e) => { if (e instanceof TypeError) throw e; return null; }); // 没网络 ≠ 失效
      if (me?.id !== SESSION.uid || SESSION.frozen || SESSION.token !== old) return false;
      SESSION.token = cur; SESSION.ver++; return true;
    })().finally(() => { renewing = null; });
    if (await renewing) return true;
    checkOwner();
  }
  return false;
}
// ---------------- 送到伺服器：只有这两个地方可以呼叫 API（test/client-rules.test.ts 会检查） ----------------
const inflight = new Set(); // 正在送的修改
// 跟日历无关、或网址里已经写明日历的写入；其他写入都用严格模式（不对就拒绝，不会存进别的日历）
const NOT_CAL = /^\/api\/(auth\/|calendars(\/|$)|join(\/|$)|push\/|notifications\/|activity\/seen|feedback$)/;
/** 登录后的请求。opts：method、body、cal（预设这个分页的日历）、key、raw（要原本的回应，用来下载）、timeout、tok（确认新钥匙用） */
async function send(path, opts = {}) {
  checkOwner();
  const method = opts.method || "GET", write = method !== "GET", tok = opts.tok || SESSION.token, uid = SESSION.uid;
  if (write && SESSION.locked && !opts.force) throw new Error(t("logging_out"));
  const cal = "cal" in opts ? opts.cal : SESSION.cal;
  const headers = { "x-client": "2", "x-lang": lang, ...(uid ? { "x-op-user": String(uid) } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...(cal ? { "x-cal": String(cal) } : {}) };
  if (write && !NOT_CAL.test(path)) headers["x-cal-strict"] = "1";
  if (opts.key) headers["x-op-key"] = opts.key;
  let body = opts.body;
  if (body && !(body instanceof FormData)) { headers["Content-Type"] = "application/json"; body = JSON.stringify(body); }
  const job = (async () => {
    const res = await fetch(API_BASE + path, { method, headers, body, ...(opts.timeout ? { signal: AbortSignal.timeout(opts.timeout) } : {}) }).catch((e) => { throw e instanceof TypeError ? e : new TypeError(e.message || "timeout"); });
    if (opts.raw && res.ok) return { res, data: null };
    return { res, data: await res.json().catch(() => undefined) };
  })();
  if (write) { inflight.add(job); job.catch(() => {}).finally(() => inflight.delete(job)); }
  const { res, data } = await job;
  if ([502, 503, 504, 546].includes(res.status)) throw Object.assign(new TypeError(`Error ${res.status}`), { maint: true, status: res.status }); // 伺服器停了 / 维修中
  if (res.status === 401 && !opts.tok) {
    if (!opts.again && (await renewToken(tok))) return send(path, { ...opts, cal, again: true }); // 401 = 什么都没做，可以再送
    sessionEnded();
    throw Object.assign(new Error(data?.error || "401"), { status: 401 });
  }
  if (res.status === 409 && data?.code === "op_user") { freezeTab(); throw new FrozenError("frozen"); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Error ${res.status}`), { status: res.status });
  if (!opts.raw && data === undefined) { if (write) return {}; throw new TypeError("bad response"); } // 回应断在一半：写入已经成功，不要再送一次
  return opts.raw ? res : data;
}
/** 还没登录的：登录、注册、忘记密码、重设密码 */
async function sendPublic(name, body) {
  if (!["login", "signup", "forgot", "reset"].includes(name)) throw new Error("not public");
  const res = await fetch(`${API_BASE}/api/auth/${name}`, { method: "POST", headers: { "x-client": "2", "x-lang": lang, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}
/** 下载（备份、附加文件） */
async function download(path, name, cal = SESSION.cal) {
  const res = await send(path, { raw: true, cal }), blob = await res.blob();
  checkOwner();
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = name || (res.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/)?.[1] || "the-legend-backup";
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
let sIdx = null; // 搜索索引（这个日历的全部活动）；有修改就重读
const NEVER = new Promise(() => {}); // 停下来的分页：旧的回应不再交给画面
async function api(path, opts = {}) {
  const write = (opts.method || "GET") !== "GET", cal0 = SESSION.cal, perCal = !write && !("cal" in opts) && !/^\/api\/(auth\/|calendars|health|push\/)/.test(path);
  if (write) { sIdx = null; if (SESSION.locked) throw new Error(t("logging_out")); }
  const isSync = /^\/api\/google\/(pull|push|sync)/.test(path), quiet = /^\/api\/(activity\/unread|notifications)/.test(path);
  if (!quiet) busyStart(isSync);
  const job = apiRaw(path, opts); if (write) { inflight.add(job); job.catch(() => {}).finally(() => inflight.delete(job)); }
  const stale = () => SESSION.frozen || (perCal && cal0 && SESSION.cal !== cal0); // 换了帐号 / 日历之后才到的旧资料
  try { const out = await job; return stale() ? NEVER : out; }
  catch (e) { if (stale() || e instanceof FrozenError) return NEVER; throw e; }
  finally { if (!quiet) busyEnd(isSync); }
}
// ---------------- 离线查看：在线时把读到的资料存一份在这台装置；离线时拿出来看（每个帐号分开） ----------------
const DATA_CACHE = "tlw-data-v2:u"; // 后面加帐号编号
const cacheKey = (path, cal = SESSION.cal) => `${location.origin}/__data/${/^\/api\/(auth\/me|calendars)$/.test(path) ? "all" : cal || "-"}${path}`; // 帐号资料、日历清单不分日历
async function cachePut(path, data, uid, cal) { if (!uid) return; try { const c = await caches.open(DATA_CACHE + uid); if (SESSION.frozen || SESSION.uid !== uid) return; await c.put(cacheKey(path, cal), new Response(JSON.stringify({ at: Date.now(), data }), { headers: { "Content-Type": "application/json" } })); } catch {} }
async function cacheGet(path, cal = SESSION.cal) { if (!SESSION.uid) return null; try { const r = await (await caches.open(DATA_CACHE + SESSION.uid)).match(cacheKey(path, cal)); return r ? await r.json() : null; } catch { return null; } }
async function clearDataCache(uid = SESSION.uid) { if (uid) try { await caches.delete(DATA_CACHE + uid); } catch {} }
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
  if (state.me && $("#main")) renderPage();
}
// 维修中（有网络，但伺服器连不上）：每 30 秒再试一次，好了就自动恢复
let maintTimer = 0;
function maintRetry() {
  if (maintTimer) return;
  maintTimer = setInterval(() => {
    if (!offline.on || !offline.maint) { clearInterval(maintTimer); maintTimer = 0; return; }
    send("/api/health").then(() => { clearInterval(maintTimer); maintTimer = 0; if (offline.on) offlineOff(); if (oqCount) flushQueue(); }).catch(() => {});
  }, 30_000);
}
// 连不上伺服器时，分辨是「这台装置没网络」还是「伺服器维修中」：能打开网站本身 = 有网络
async function serverDown(e) {
  if (e?.maint) return true;
  if (!navigator.onLine) return false;
  try { const r = await fetch(`${location.pathname.replace(/[^/]*$/, "")}manifest.json?ping=${Date.now()}`, { cache: "no-store" }); return r.ok; } catch { return false; }
}
window.addEventListener("online", () => { if (offline.on) api("/api/auth/me").then(() => offlineOff()).catch(() => {}); else if (oqCount) flushQueue(); });
const reportsFrame = () => document.querySelector(".frame-page iframe")?.contentWindow || null;
const fromReports = (e) => !SESSION.frozen && e.origin === location.origin && !!e.source && e.source === reportsFrame();
window.addEventListener("message", (e) => { if (fromReports(e) && e.data?.type === "offline") offlineOn(e.data.at || Date.now()); });
const NO_CACHE = /^\/api\/(photos\/|admin\/backup)/;
// ---------------- 离线修改：先排队存在这台装置（IndexedDB，照片也可以），有网络后自动上传 ----------------
// 每一笔都写明是谁的（uid）、哪个日历（cal）。上传成功才删；失败的留着：
//   wait = 等上传（net：没网络；next_at：几时再试） · sending = 正在送（lease：到几时） · need = 伺服器拒绝，要你处理
const OQ_OK = /^\/api\/(events(\/-?\d+(\/posts)?)?|comments\/\d+|photos\/\d+)$/; // 离线可以做的：活动新增 / 修改 / 删除、留言、照片
const RETRY = [5, 30, 120, 600], SEND_MS = 90_000, LEASE_MS = 120_000;
const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
function oqDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("tlw-offline-v2", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("q", { keyPath: "id", autoIncrement: true }).createIndex("uid", "uid");
      r.result.createObjectStore("tmp", { keyPath: ["uid", "tmp"] }); // 离线新增的临时编号 → 真的编号
      r.result.createObjectStore("old", { keyPath: "key" }); // 旧资料里已经处理过的
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
/** 一个 transaction 做完全部；做到一半失败就全部不算 */
async function oqTx(mode, fn) {
  const db = await oqDb();
  try {
    const tx = db.transaction(["q", "tmp", "old"], mode), done = new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
    done.catch(() => {});
    let out; try { out = await fn((n) => tx.objectStore(n)); } catch (e) { try { tx.abort(); } catch {} throw e; }
    await done; return out;
  } finally { db.close(); }
}
const oqAll = async (uid = SESSION.uid) => { if (!uid) return []; try { return (await oqTx("readonly", (s) => rq(s("q").index("uid").getAll(uid)))) || []; } catch { return []; } };
const oqAdd = (op) => oqTx("readwrite", (s) => rq(s("q").add(op)));
// 从旧资料搬来的（from）→ 拿掉「处理过了」的记号，回到旧资料清单，可以重新选日历
const oqDel = (id, uid = SESSION.uid) => oqTx("readwrite", async (s) => { const o = await rq(s("q").get(id)); if (o?.uid !== uid || o.state === "sending") return; if (o.from) await rq(s("old").delete(o.from)); await rq(s("q").delete(id)); });
const oqSet = (id, patch) => oqTx("readwrite", async (s) => { const o = await rq(s("q").get(id)); if (o) await rq(s("q").put({ ...o, ...patch })); });
/** 送之前先占住（别的分页就不会再送同一笔）；占不到 = null */
const oqClaim = (id) => oqTx("readwrite", async (s) => { const o = await rq(s("q").get(id)); if (!o || o.state === "need" || (o.state === "sending" && o.lease > Date.now())) return null; const n = { ...o, state: "sending", lease: Date.now() + LEASE_MS }; await rq(s("q").put(n)); return n; });
/** 成功：删掉这一笔，同时记下真的编号（一起成功或一起失败） */
const oqDone = (op, realId) => oqTx("readwrite", async (s) => {
  if (op.tmp && realId) {
    await rq(s("tmp").put({ uid: op.uid, tmp: op.tmp, id: realId }));
    for (const o of await rq(s("q").index("uid").getAll(op.uid))) if (evOf(o.path) === String(op.tmp)) await rq(s("q").put({ ...o, path: o.path.replace(/events\/-\d+/, `events/${realId}`) }));
  }
  await rq(s("q").delete(op.id));
});
const tmpReal = async (tmp, uid = SESSION.uid) => { try { return (await oqTx("readonly", (s) => rq(s("tmp").get([uid, Number(tmp)]))))?.id || null; } catch { return null; } };
let oqCount = 0;
async function oqRefresh() { const l = await oqAll(); if (SESSION.frozen) return l; oqCount = l.length; return l; }
const evOf = (path) => /^\/api\/events\/(-?\d+)/.exec(path)?.[1] || null;
// 离线时：把排队中的修改套在资料上，画面马上看得到（只用自己的、这个日历的）
async function overlay(path, data, uid = SESSION.uid, cal = SESSION.cal) {
  if (!oqCount) return data;
  const all = await oqAll(uid); if (!all.length) return data;
  const labOf = (id) => (state.config?.labelList || []).find((l) => l.id === id);
  const apply = (ev, b) => { Object.assign(ev, b); if ("label_id" in b) { const l = labOf(b.label_id); ev.label = l ? l.color : null; } ev._pending = true; return ev; };
  const created = (op) => apply({ id: op.tmp, title: "", start: op.body.start, end: null, all_day: 0, notes: "", calendar_id: Number(op.cal) || null, feed: [] }, { ...op.body, all_day: op.body.all_day ? 1 : 0 });
  const list = /^\/api\/events(\?|$)/.test(path), one = /^\/api\/events\/(-?\d+)$/.exec(path);
  if (list && Array.isArray(data)) {
    let out = data.slice();
    const u = new URL(path, location.origin), from = u.searchParams.get("from"), to = u.searchParams.get("to");
    for (const op of all.filter((x) => String(x.cal) === String(cal))) {
      const m = /^\/api\/events(?:\/(-?\d+))?(?:\?.*)?$/.exec(op.path); if (!m) continue;
      if (op.method === "POST" && !m[1]) { const ev = created(op); if ((!from || ev.start >= from) && (!to || ev.start < to)) out.push(ev); }
      else if (op.method === "PATCH") { const ev = out.find((x) => String(x.id) === m[1]); if (ev) apply(ev, op.body); }
      else if (op.method === "DELETE") out = out.filter((x) => String(x.id) !== m[1]);
    }
    return out.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  }
  if (one) {
    let ev = data ? { ...data, feed: [...(data.feed || [])] } : null;
    for (const op of all) {
      if (op.method === "POST" && op.path === "/api/events" && String(op.tmp) === one[1]) ev = created(op);
      if (!ev || evOf(op.path) !== one[1]) continue;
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
  const method = opts.method || "GET", uid = SESSION.uid, cal = "cal" in opts ? opts.cal : SESSION.cal, queueable = method !== "GET" && OQ_OK.test(path);
  opts = { ...opts, cal, ...(queueable && !opts.key ? { key: newKey() } : {}) };
  // 离线新增的活动（临时编号）：已经上传 → 换成真的编号；还没有 → 只看 / 改这台装置上的
  if (/^\/api\/events\/-\d+/.test(path)) {
    const real = await tmpReal(evOf(path), uid);
    if (real) path = path.replace(/events\/-\d+/, `events/${real}`);
    else if (method === "GET") return overlay(path, null, uid, cal);
    else if (!queueable) throw new Error(t("offline_noedit"));
    else { const out = await queueWrite(path, opts); setTimeout(flushQueue, 50); return out; }
  }
  // 同一个活动还有没上传的修改 → 排在它后面，不要抢先（不然旧的会盖掉新的）
  if (queueable && oqCount && evOf(path) && (await oqAll(uid)).some((o) => evOf(o.path) === evOf(path))) { const out = await queueWrite(path, opts); setTimeout(flushQueue, 50); return out; }
  try {
    const data = await send(path, opts);
    if (method === "GET" && !NO_CACHE.test(path)) cachePut(path, data, uid, cal);
    if (SESSION.frozen) return data;
    if (offline.on) offlineOff();
    if (oqCount) setTimeout(flushQueue, 50); // 有网络了 → 把排队的修改送出去
    return method === "GET" ? overlay(path, data, uid, cal) : data;
  } catch (e) {
    if (!(e instanceof TypeError) || SESSION.frozen) throw e; // 不是网络问题（例如密码错）→ 照常显示
    const down = await serverDown(e);
    if (SESSION.frozen) throw new FrozenError("frozen");
    if (method !== "GET") {
      if (!queueable) { offlineOn(Date.now(), down); throw new Error(t(down ? "maint_noedit" : "offline_noedit")); }
      const out = await queueWrite(path, opts); offlineOn(Date.now(), down); return out;
    }
    const c = await cacheGet(path, cal);
    if (!c) { offlineOn(Date.now(), down); throw new Error(t(down ? "maint_nodata" : "offline_nodata")); }
    offlineOn(c.at || Date.now(), down);
    return overlay(path, c.data ?? null, uid, cal);
  }
}
// PR 1 还没解决（PR 2 处理）：伺服器已经存好、但回应丢失（断线、超时）时，这里会再送一次 → 可能重复新增。
// key 已经跟着送出（x-op-key），后端还没有用它挡重复
// 不能马上送的修改 → 排队（绑定现在这个帐号和这个日历）；回传画面要的资料
async function queueWrite(path, opts) {
  const uid = SESSION.uid, cal = opts.cal;
  if (!uid || !cal) throw new Error(t("offline_noedit"));
  const op = { uid, cal: String(cal), key: opts.key || newKey(), state: "wait", net: true, tries: 0, next_at: 0, path, method: opts.method, at: Date.now() };
  if (opts.body instanceof FormData) op.form = [...opts.body.entries()].map(([k, v]) => ({ k, v }));
  else if (opts.body) op.body = opts.body;
  if (op.method === "POST" && path === "/api/events") op.tmp = -(Date.now() * 1000 + Math.floor(Math.random() * 1000));
  const one = /^\/api\/events\/(\d+)(\?|$)/.exec(path), evPath = evOf(path) ? `/api/events/${evOf(path)}` : null;
  if (one) { const c = await cacheGet(evPath, cal) || await cacheGet(evPath); if (op.method === "PATCH") op.base = c?.data || null; op.title = c?.data?.title || ""; } // 记下离线前的样子，之后用来检查别人有没有同时改
  if (evPath && !op.title) op.title = (await oqAll(uid)).find((o) => String(o.tmp) === evOf(path))?.body?.title || "";
  if (SESSION.frozen || SESSION.uid !== uid) throw new FrozenError("frozen");
  await oqAdd(op); oqCount++; tellTabs({ type: "queue" });
  if (op.tmp) return overlay(`/api/events/${op.tmp}`, null, uid, cal);
  if (evPath && op.method !== "DELETE") return overlay(evPath, (await cacheGet(evPath, cal))?.data ?? null, uid, cal);
  return { ok: true, queued: true };
}
// 有网络后：按顺序送出；同一个活动前面的还没好，后面的就等，不挡其他活动
let flushing = null, retryTimer = 0;
function flushQueue({ force = false, wait = false } = {}) {
  if (!token() || !SESSION.uid || (SESSION.locked && !wait)) return Promise.resolve();
  if (flushing) return flushing;
  const uid = SESSION.uid, run = () => flushOnce(uid, force);
  const job = navigator.locks ? navigator.locks.request(`tlw-queue-${uid}`, wait ? {} : { ifAvailable: true }, (l) => (l ? run() : undefined)) : run();
  return (flushing = job.catch((e) => { if (!SESSION.frozen) console.error("[queue]", e); }).finally(() => { flushing = null; if (!SESSION.frozen) oqRefresh().then(scheduleRetry); }));
}
function scheduleRetry(ops) {
  clearTimeout(retryTimer);
  const at = ops.filter((o) => o.state !== "need").map((o) => (o.state === "sending" ? o.lease : o.next_at) || Date.now() + 5000);
  if (at.length && !SESSION.frozen) retryTimer = setTimeout(flushQueue, Math.max(1000, Math.min(...at) - Date.now()));
  drawNeed(ops);
}
async function flushOnce(uid, force) {
  const seen = new Set(), issues = []; let done = 0, stop = false;
  while (!stop && !SESSION.frozen && SESSION.uid === uid) {
    const ops = await oqAll(uid), now = Date.now(), held = new Set(); let op = null;
    for (const o of ops) {
      const ev = o.tmp ? String(o.tmp) : evOf(o.path), ready = o.state !== "need" && !(o.state === "sending" && o.lease > now) && (force || o.net || !(o.next_at > now));
      if (!seen.has(o.id) && ready && !(ev && held.has(ev))) { op = o; break; }
      if (ev) held.add(ev);
    }
    if (!op) break;
    seen.add(op.id);
    if (!(op = await oqClaim(op.id))) continue;
    if (SESSION.frozen || SESSION.uid !== uid) { await oqSet(op.id, { state: "wait", lease: 0 }); break; }
    let path = op.path, later = null;
    if (evOf(path)?.startsWith("-")) {
      const real = await tmpReal(evOf(path), uid);
      if (!real) { await oqSet(op.id, { state: "need", err: t("sync_no_parent") }); continue; } // 那个活动已经不在队列里，也没有上传成功
      path = path.replace(/events\/-\d+/, `events/${real}`);
    }
    try {
      if (op.method === "PATCH" && op.base) {
        const cur = await send(path, { cal: op.cal, force: true, timeout: SEND_MS }).catch((e) => { if (e instanceof TypeError || e.status === 401 || e instanceof FrozenError) throw e; return null; });
        const keys = ["title", "start", "end", "notes", "label", "template_id", "brand", "person_id"];
        if (cur && keys.some((k) => String(cur[k] ?? "") !== String(op.base[k] ?? ""))) later = t("sync_changed", { n: op.title || cur.title });
      }
      let body = op.body;
      if (op.form) { body = new FormData(); op.form.forEach(({ k, v }) => (v instanceof Blob ? body.append(k, v, "photo.jpg") : body.append(k, v))); }
      const res = await send(path, { method: op.method, body, cal: op.cal, key: op.key, force: true, timeout: SEND_MS });
      await oqDone(op, res?.id); done++; if (later) issues.push(later);
    } catch (e) {
      const wait = (x = {}) => { const tries = (op.tries || 0) + 1; return oqSet(op.id, { state: "wait", lease: 0, net: false, tries, next_at: Date.now() + RETRY[Math.min(tries, RETRY.length) - 1] * 1000, ...x }); };
      if (e.status === 401 || e instanceof FrozenError) { await oqSet(op.id, { state: "wait", lease: 0, net: true }); stop = true; } // 登录失效 / 换人：停止，全部留着
      else if (op.method === "DELETE" && e.status === 404) { await oqDone(op); done++; } // 已经不在了 = 做完了
      else if (e instanceof TypeError && !e.maint) { await wait({ net: true }); stop = true; } // 又没网络了 → 下次再送
      else if (e.maint) { await wait(); stop = true; }
      else if (e.status >= 500 || e.status === 408 || e.status === 429) await wait();
      else await oqSet(op.id, { state: "need", lease: 0, err: e.message });
    }
  }
  if (SESSION.frozen || SESSION.uid !== uid) return;
  await oqRefresh(); tellTabs({ type: "queue" });
  if (!done || SESSION.locked) return;
  toast(t("synced_n", { n: done })); chime("ok");
  if (offline.on && !oqCount) offlineOff(); else if (state.me && $("#main")) renderPage();
  if (issues.length) confirmBox({ title: t("sync_issues"), text: issues.join("\n"), ok: t("got_it"), danger: false });
}
// 同一个帐号的分页互相通知：队列变了、正在登出
const tabs = "BroadcastChannel" in window ? new BroadcastChannel("tlw-tabs") : null;
const tellTabs = (m) => { try { tabs?.postMessage({ ...m, uid: SESSION.uid, tab: SESSION.tab }); } catch {} };
let lockTimer = 0;
function setLock(on) { SESSION.locked = on; clearTimeout(lockTimer); if (on) lockTimer = setTimeout(() => { SESSION.locked = false; }, 5 * 60_000); } // 登出的分页不见了也不会永远锁住
if (tabs) tabs.onmessage = (e) => {
  const m = e.data || {}; if (SESSION.frozen || !SESSION.uid || m.uid !== SESSION.uid || m.tab === SESSION.tab) return;
  if (m.type === "queue") oqRefresh().then(drawNeed);
  if (m.type === "lock") setLock(!!m.on);
};
/** 进入 App 后：继续上传自己的；有旧资料就提醒 */
async function startQueue() { const l = await oqRefresh(); drawNeed(l); if (l.length && navigator.onLine) setTimeout(flushQueue, 1500); }
// ---------------- 需要处理的：伺服器拒绝的修改、旧版留下没有写是谁的资料 ----------------
/** 旧的离线资料：只读，不会改也不会删；没有旧资料库就不建立 */
async function oldAll() {
  const db = await new Promise((res) => { let r; try { r = indexedDB.open("tlw-offline"); } catch { return res(null); } r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains("q")) return [];
    const list = await rq(db.transaction("q", "readonly").objectStore("q").getAll()), done = new Set((await oqTx("readonly", (s) => rq(s("old").getAllKeys()))));
    return list.filter((o) => !done.has(oldKey(o)) && !done.has(dropKey(o)));
  } catch { return []; } finally { db.close(); }
}
const oldKey = (o) => `${o.id}:${o.at}`, dropKey = (o) => `${oldKey(o)}:u${SESSION.uid}`; // 上传过：每个人都不再列出；放弃：只有放弃的人不再看到（可能是别人的）
let needSkip = "";
async function drawNeed(ops) {
  const old = await oldAll(), need = (ops || (await oqAll())).filter((o) => o.state === "need"), sig = `${need.length}/${old.length}`;
  if (SESSION.frozen) return;
  document.querySelector(".need-note")?.remove();
  if (!$("#main") || (!need.length && !old.length) || needSkip === sig) return;
  const el = document.createElement("div"); el.className = "svc-note need-note"; el.setAttribute("role", "status");
  el.innerHTML = `<span class="off-dot"></span><span class="grow">${need.length ? t("need_n", { n: need.length }) : t("old_n", { n: old.length })}</span><button type="button" class="btn sm" data-see>${t("need_see")}</button><button type="button" class="btn ghost sm" data-later>${t("later")}</button>`;
  el.querySelector("[data-later]").onclick = () => { needSkip = sig; el.remove(); };
  el.querySelector("[data-see]").onclick = () => { el.remove(); openNeed(); };
  document.body.append(el);
}
const opName = (o) => o.body?.title || o.title || (o.form || []).find((x) => x.k === "text")?.v || "—";
const opKind = (o) => t(o.method === "DELETE" ? "op_del" : /\/posts$/.test(o.path) ? "op_post" : o.method === "PATCH" ? "op_edit" : "op_add");
async function openNeed() {
  const uid = SESSION.uid, need = (await oqAll()).filter((o) => o.state === "need"), old = await oldAll();
  if (SESSION.frozen) return;
  const calName = (id) => state.cals.find((c) => String(c.id) === String(id))?.name || "—";
  const row = (o, i, inner) => `<div class="item" data-i="${i}"><div class="grow"><b>${esc(opName(o))}</b><div class="sub">${esc(opKind(o))} · ${esc(new Date(o.at).toLocaleString(loc(), { dateStyle: "medium", timeStyle: "short" }))}</div>${inner}</div></div>`;
  showDlg("#dlg2", `<div class="dlg"><div class="dlg-head"><h2>${t("need_head")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div><div class="dlg-body">
    ${need.length ? `<div class="list" id="need-own">${need.map((o, i) => row(o, i, `<div class="err">${esc(calName(o.cal))} · ${esc(o.err || "")}</div><div class="row"><button type="button" class="btn sm" data-try>${t("try_again")}</button><button type="button" class="btn ghost sm" data-drop>${t(o.from ? "old_repick" : "cf_discard_ok")}</button></div>`)).join("")}</div>` : ""}
    ${old.length ? `<h3>${t("old_title")}${tip(t("old_tip"))}</h3><div class="list" id="need-old">${old.map((o, i) => row(o, i, `<div class="row"><select class="input" aria-label="${t("calendar")}"><option value="">${t("old_pick")}</option>${state.cals.filter((c) => c.role !== "viewer").map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select><button type="button" class="btn sm" data-up>${t("old_up")}</button><button type="button" class="btn ghost sm" data-drop>${t("cf_discard_ok")}</button></div>`)).join("")}</div>` : ""}
    ${!need.length && !old.length ? `<p class="empty">${t("need_none")}</p>` : ""}</div></div>`, (d) => {
    const again = async () => { const l = await oqRefresh(); if (l.some((o) => o.state === "need") || (await oldAll()).length) openNeed(); else d.close(); };
    $("#need-own", d)?.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-try],[data-drop]"); if (!b) return; const o = need[b.closest("[data-i]").dataset.i]; b.disabled = true;
      if ("try" in b.dataset) { await oqSet(o.id, { state: "wait", next_at: 0, net: true }); await flushQueue({ force: true }); }
      else if (o.from || await confirmBox({ title: t("cf_drop", { n: opName(o) }), text: t("cf_cant_undo"), ok: t("cf_discard_ok") })) await oqDel(o.id, uid);
      else { b.disabled = false; return; }
      again(); if ($("#main")) renderPage();
    });
    $("#need-old", d)?.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-up],[data-drop]"); if (!b) return; const o = old[b.closest("[data-i]").dataset.i];
      if ("drop" in b.dataset) { if (await confirmBox({ title: t("cf_drop", { n: opName(o) }), text: t("cf_cant_undo"), ok: t("cf_discard_ok") })) { await oqTx("readwrite", (s) => rq(s("old").put({ key: dropKey(o), did: "drop", uid }))); again(); } return; }
      const sel = b.parentElement.querySelector("select"), cal = sel.value; if (!cal) return focusFirst(sel);
      if (!(await confirmBox({ title: t("cf_old_up", { n: opName(o) }), text: t("cf_old_up_t", { me: state.me.name, c: calName(cal) }), ok: t("old_up"), danger: false }))) return;
      if (SESSION.frozen || SESSION.uid !== uid) return;
      try { await adoptOld(o, uid, cal); await oqRefresh(); await flushQueue({ force: true }); again(); if ($("#main")) renderPage(); } catch (er) { fail(er); }
    });
  });
}
/** 一笔旧资料 → 放进自己的队列（同一个 transaction 记下「处理过了」，不会放两次） */
async function adoptOld(o, uid, cal) {
  const { id, base, ...rest } = o; let path = o.path;
  if (evOf(path)?.startsWith("-")) { // 旧的离线新增：旧版上传过的，或刚才已经放进来的
    let m = {}; try { m = JSON.parse(store.get("tlw-tmpmap") || "{}"); } catch {}
    const tmp = Number(evOf(path));
    if (m[tmp]) path = path.replace(/events\/-\d+/, `events/${m[tmp]}`);
    else if (!(await tmpReal(tmp, uid)) && !(await oqAll(uid)).some((x) => x.tmp === tmp)) throw new Error(t("old_parent"));
  }
  await oqTx("readwrite", async (s) => { await rq(s("old").add({ key: oldKey(o), did: "up", uid })); await rq(s("q").add({ ...rest, base, path, uid, cal: String(cal), key: newKey(), from: oldKey(o), state: "wait", net: true, tries: 0, next_at: 0 })); });
}
// ---------------- 登出：先上传，没传完的留给这个帐号，不会给别人 ----------------
async function logoutFlow() {
  const uid = SESSION.uid, lock = (on) => { setLock(on); tellTabs({ type: "lock", on }); }, cap = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  lock(true);
  try {
    for (;;) {
      await cap(Promise.allSettled([...inflight]), SEND_MS); // 正在送的不中断
      if (SESSION.frozen) return false;
      let left = await oqRefresh();
      if (left.length && navigator.onLine) { await cap(flushQueue({ force: true, wait: true }), 20_000); left = await oqRefresh(); }
      if (SESSION.frozen) return false;
      if (!left.length) break;
      const need = left.some((o) => o.state === "need");
      const pick = await choiceBox({ title: t("out_left", { n: left.length }), text: t("out_left_t"), options: [["keep", t("out_keep")], need ? ["fix", t("out_fix")] : ["wait", t("out_wait")]] });
      if (pick === "keep") break;
      if (pick === "wait") { await new Promise((r) => setTimeout(r, 3000)); continue; }
      if (pick === "fix") openNeed();
      return false;
    }
    if (SESSION.frozen || SESSION.uid !== uid) return false;
    await cap(Promise.allSettled([...inflight]), SEND_MS);
    await cap(dropPush(), 4000); // 这台装置不再收到这个帐号的提醒
    if (navigator.onLine) await cap(send("/api/auth/logout", { method: "POST", force: true }).catch(() => {}), 4000);
    if (SESSION.frozen) return false;
    ending = true; await clearDataCache(uid); clearOwnToken(); location.reload(); // 整页重来：记忆体里的资料也清掉
    return true;
  } finally { if (!ending) lock(false); }
}
const photoUrl = (id) => (String(id).startsWith("blob:") ? id : ""); // 照片网址由服务器给（f.url，不含登录钥匙）；离线新增的照片用这台装置上的档案

// ---------------- 服务状态通知：Supabase / Cloudflare / GitHub 有问题或正在维修（伺服器每 15 分钟检查一次） ----------------
async function checkServices() {
  let h; try { h = await send("/api/health"); } catch { return; }
  const seen = JSON.parse(store.get("tlw-health-seen") || "[]");
  const p = (h.problems || []).find((x) => x.id !== "client:update" && !seen.includes(x.id));
  document.querySelector(".svc-note:not(.need-note)")?.remove();
  if (!p) return;
  const el = document.createElement("div");
  el.className = "svc-note"; el.setAttribute("role", "status");
  el.innerHTML = `<span class="off-dot"></span><span class="grow">${esc(t(p.impact === "maintenance" ? "health_maint" : "health_issue", { svc: p.svc }))}</span><button type="button" class="btn sm">${t("got_it")}</button>`;
  el.querySelector("button").onclick = () => { store.set("tlw-health-seen", JSON.stringify([...seen, p.id].slice(-30))); el.remove(); checkServices(); };
  document.body.append(el);
}
function startServiceCheck() { checkServices(); if (!startServiceCheck.t) startServiceCheck.t = setInterval(checkServices, 15 * 60_000); }
