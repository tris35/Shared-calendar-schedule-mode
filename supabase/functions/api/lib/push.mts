// 手机通知（Web Push）：活动提醒送到每个成员的手机（装了 App 并按了「允许」的）
// 不用第三方套件：VAPID 签名（ES256）和内容加密（RFC 8291 aes128gcm）都用 WebCrypto 做
import { Buffer } from "node:buffer";
import * as db from "./db.mts";
import { getSettings, saveSettings } from "./settings.mts";
import { reminderMinutesFor } from "./gcal.mts";

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}

// ---------- VAPID 金钥：第一次用时自动产生，存在 kv（只在服务器） ----------
type Vapid = { publicKey: string; privateJwk: JsonWebKey };
export async function vapidKeys(): Promise<Vapid> {
  const s: any = await getSettings();
  if (s.vapid?.publicKey && s.vapid?.privateJwk) return s.vapid;
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const vapid = { publicKey: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)), privateJwk: await crypto.subtle.exportKey("jwk", kp.privateKey) };
  await saveSettings({ vapid } as any);
  return vapid;
}
async function vapidJwt(endpoint: string, v: Vapid, subject: string) {
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", v.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(sig)}`;
}

// ---------- 内容加密（RFC 8291） ----------
export async function encryptPayload(p256dh: string, auth: string, payload: Uint8Array) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, cat(enc.encode("WebPush: info\0"), uaPub, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, cat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

// 只送到真正的推送服务（避免被拿来打别的网址）
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(.+\.)?push\.apple\.com$/, /^(.+\.)?push\.services\.mozilla\.com$/, /^(.+\.)?notify\.windows\.com$/, /^(.+\.)?push\.microsoft\.com$/];
export function okEndpoint(endpoint: string) {
  try {
    const u = new URL(endpoint);
    if (Deno.env.get("PUSH_TEST_ENDPOINT") && endpoint.startsWith(Deno.env.get("PUSH_TEST_ENDPOINT")!)) return true; // 本机测试用
    return u.protocol === "https:" && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch { return false; }
}

/** 送一则通知；回传 HTTP 状态（404 / 410 = 这台手机已经取消，删掉） */
export async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, data: unknown, subject: string) {
  if (!okEndpoint(sub.endpoint)) return 400;
  const v = await vapidKeys();
  const body = await encryptPayload(sub.p256dh, sub.auth, enc.encode(JSON.stringify(data)));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: { Authorization: `vapid t=${await vapidJwt(sub.endpoint, v, subject)}, k=${v.publicKey}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: "high" },
    body,
  }).catch(() => null);
  await res?.body?.cancel().catch(() => {});
  return res?.status ?? 0;
}

// ---------- 提醒：每分钟检查一次，到时间的就送 ----------
const TXT: Record<string, Record<string, string>> = {
  zh: { all_day: "全天", today: "今天", tomorrow: "明天", now: "现在开始" },
  en: { all_day: "All day", today: "Today", tomorrow: "Tomorrow", now: "Starting now" },
};
function whenText(e: any, tz: string, lang: string, now: number) {
  const L = TXT[lang] || TXT.en, loc = lang === "zh" ? "zh-CN" : "en-GB";
  const zone = !e.all_day && e.time_zone ? e.time_zone : tz;
  const ymd = (d: number | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: zone });
  const day = ymd(e.start) === ymd(now) ? L.today : ymd(e.start) === ymd(now + 86400000) ? L.tomorrow
    : new Date(e.start).toLocaleDateString(loc, { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
  if (e.all_day) return `${day} · ${L.all_day}`;
  const tm = (d: string) => new Date(d).toLocaleTimeString(lang === "zh" ? "zh-CN" : "en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true });
  return `${day} ${tm(e.start)}${e.end ? ` – ${tm(e.end)}` : ""}${e.time_zone && e.time_zone !== tz ? ` (${e.time_zone.split("/").pop()!.replace(/_/g, " ")})` : ""}`;
}

/**
 * 一个活动的每一次提醒：{ m 几分钟前, day 那一天的开始（ISO）, at 要响的时间 }。
 * 多天的全天活动（例如 30–31 Dec）：每一天都照同样的设定提醒一次（30 Dec 的前一天、31 Dec 的前一天都会响）。最多 31 天。
 */
export function reminderTimes(e: any, tz: string) {
  const out: { m: number; day: string; at: number }[] = [];
  const s = Date.parse(e.start);
  const lastDay = e.all_day && e.end ? Date.parse(e.end) : s; // 全天活动的 end = 最后一天（含）
  const days = Math.min(30, Math.max(0, Math.round((lastDay - s) / 86400_000)));
  for (const m of reminderMinutesFor(e, tz)) {
    for (let k = 0; k <= days; k++) {
      const d = s + k * 86400_000;
      out.push({ m, day: new Date(d).toISOString(), at: d - m * 60_000 });
    }
  }
  return out;
}

/** 到时间的提醒送出去（每个活动、每个提醒、每次开始时间只送一次）。慢了几分钟也会补送（最多 15 分钟） */
/** 测试通知（维护用，要 cron 钥匙）：发 n 个「testing (1)…」给所有开了通知的设备，每个隔 gapMs */
export async function sendTestPushes(siteUrl: string, n = 3, gapMs = 1500) {
  const subject = siteUrl.startsWith("https://") ? siteUrl : "https://github.com/tris35/Shared-calendar-schedule-mode";
  const subs: any[] = await db.allPushSubs();
  const results: string[] = [];
  for (let i = 1; i <= Math.min(n, 10); i++) {
    if (i > 1) await new Promise((r) => setTimeout(r, gapMs));
    for (const s of subs) {
      const st = await sendPush(s, { title: `testing (${i})`, body: "", tag: `test-${Date.now()}-${i}`, url: siteUrl }, subject).catch(() => 0);
      results.push(String(st));
    }
  }
  return { devices: subs.length, results };
}
/**
 * Android App 用：这个人接下来 days 天要响的提醒（手机自己存起来，时间到由手机自己响，不靠网络）。
 * key 包含活动、几分钟前、开始时间：活动改了时间 → key 变了 → 手机取消旧的、排新的。
 */
export async function upcomingFor(userId: number, lang: string, siteUrl: string, now = Date.now(), days = 14) {
  const events = await db.eventsForRemindersOfUser(userId, new Date(now - 86400_000).toISOString(), new Date(now + (days + 30) * 86400_000).toISOString());
  const out: { key: string; at: number; title: string; body: string; url: string }[] = [];
  for (const e of events as any[]) {
    const tz = (await db.calendarTz(e.calendar_id)) || (await getSettings()).timezone;
    for (const { m, day, at } of reminderTimes(e, tz)) {
      if (at < now - 60_000 || at > now + days * 86400_000) continue;
      out.push({ key: `${e.id}-${m}-${Date.parse(day)}`, at, title: e.title, body: [whenText({ ...e, start: day }, tz, lang, at), e.location].filter(Boolean).join(" · "), url: `${siteUrl}?cal=${e.calendar_id}&ev=${e.id}` });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 400);
}
/**
 * 送出到时间的提醒（每分钟跑一次）。每个活动各一个通知（跟 Google 日历一样，叠在一起、往下拉一个一个看）。
 * 准时：每次也先找好「下一分钟内」要发的，等到那一秒才发（不是到了那一分钟才开始找，所以不会慢几秒）。
 * 同一时间有好几个：一个一个发，每个之间隔 gapMs（默认 1 秒），手机才不会把几个一起到的吞掉。
 * 发之前才记「已发」（markReminderSent），所以下一次排程不会重复发；这次中途停掉 → 下一次排程会补发。
 * 每一个的结果记在 push_sent.results（例如 "201"、"410"），数量不对时查得到。
 */
export async function sendDueReminders(siteUrl: string, now = Date.now(), opts: { gapMs?: number; aheadMs?: number } = {}) {
  const subject = siteUrl.startsWith("https://") ? siteUrl : "https://github.com/tris35/Shared-calendar-schedule-mode";
  const gap = opts.gapMs ?? 1000, ahead = opts.aheadMs ?? 60_000, t0 = Date.now();
  const realTime = (at: number) => t0 + (at - now); // 测试用的 now 可以不是现在
  const sleepUntil = async (t: number) => { const ms = Math.min(t - Date.now(), t0 + 100_000 - Date.now()); if (ms > 0) await new Promise((r) => setTimeout(r, ms)); };
  const events = await db.eventsForReminders(new Date(now - 15 * 60_000).toISOString(), new Date(now + 29 * 86400_000).toISOString());
  const list: { e: any; m: number; at: number; tz: string; day: string }[] = [];
  for (const e of events as any[]) {
    const tz = (await db.calendarTz(e.calendar_id)) || (await getSettings()).timezone;
    for (const { m, day, at } of reminderTimes(e, tz)) {
      if (at > now + ahead || at < now - 15 * 60_000) continue; // 15 分钟前到下一分钟
      list.push({ e, m, at, tz, day });
    }
  }
  list.sort((a, b) => a.at - b.at || a.e.id - b.e.id);
  let sent = 0, due = 0, gone = 0;
  const lastPush = new Map<number, number>(); // 每台手机上一次发的时间（间隔只算同一台手机）
  const subsCache = new Map<number, any[]>();
  for (const { e, m, at, tz, day } of list) {
    await sleepUntil(realTime(at)); // 还没到时间 → 等到那一秒
    if (!(await db.markReminderSent(e.id, m, day))) continue; // 已经送过（别的排程送了）
    due++;
    if (!subsCache.has(e.calendar_id)) subsCache.set(e.calendar_id, await db.pushSubsForCalendar(e.calendar_id));
    const results: string[] = [];
    for (const s of subsCache.get(e.calendar_id)!) {
      const prev = lastPush.get(s.id);
      if (prev && gap > 0) await sleepUntil(prev + gap); // 同一台手机：一个一个发，中间隔 1 秒
      lastPush.set(s.id, Date.now());
      const lang = s.lang === "zh" ? "zh" : "en";
      const st = await sendPush(s, {
        title: e.title, body: [whenText({ ...e, start: day }, tz, lang, Math.max(now, at)), e.location].filter(Boolean).join(" · "),
        tag: `ev-${e.id}-${m}-${day.slice(0, 10)}`, url: `${siteUrl}?cal=${e.calendar_id}&ev=${e.id}`,
      }, subject).catch((err) => { console.error("[通知]", err?.message || err); return 0; }); // 0 = 连不上推送服务
      results.push(String(st));
      if (st >= 200 && st < 300) { sent++; await db.touchPushSub(s.id); }
      else if (st === 404 || st === 410) { gone++; await db.deletePushSubById(s.id); }
    }
    await db.savePushResults(e.id, m, day, results.join(",") || "no_device").catch((err) => console.error("[通知结果]", err));
  }
  return { due, sent, gone };
}
