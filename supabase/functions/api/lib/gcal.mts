// 同步到 Google 日历（单向：本 App → Google 日历）。不使用 Google Drive。
// 每个人用自己的帐号连接「自己填的 Gmail」：App 在那个 Gmail 的 Google 日历里建立「共享日历」，之后自动更新。
// 每个行程：标题、时间、颜色、成员、备注、所有留言（谁、什么时候），照片以「看照片」链接列出
// （Google 日历不能直接显示图片），前一天 12:00 由 Google 日历通知。
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import * as db from "./db.mts";
import { env, apiBase, appUrl } from "./env.mts";
import { deletePhotoData } from "./photos.mts";
import { enqueueRevoke } from "./revoke.mts";
import { calLabels, labelForGoogleColor, calTemplates, extraLines } from "./dashboard.mts";
export { deletePhotoData };
import { getSettings, sign, verify, photoSignature, type Settings } from "./settings.mts";
import { reminderAt, wallToUtc } from "./time.mts";
import { desc, normLang, LOCALES, type Lang } from "./i18n.mts";

const API = env("GOOGLE_API_BASE") || "https://www.googleapis.com";        // 本地测试可改
const TOKEN_URL = env("GOOGLE_TOKEN_URL") || "https://oauth2.googleapis.com/token";
const AUTH_URL = env("GOOGLE_AUTH_URL") || "https://accounts.google.com/o/oauth2/v2/auth";
// Schedule Mode：多要「只读通讯录」，用 booking number 找客户电话
// 只要日历权限（不再读通讯录：WhatsApp 提醒已经不用）
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar"];
const PEOPLE_API = env("GOOGLE_PEOPLE_API_BASE") || "https://people.googleapis.com";
type Link = { user_id: number; gmail: string; refresh_token: string; calendar_id: string };

export function clientCredentials() {
  const id = env("GOOGLE_CLIENT_ID"), secret = env("GOOGLE_CLIENT_SECRET");
  return id && secret ? { id, secret } : null;
}
// 网页（App）网址：APP_URL（GitHub Pages）；后端网址：apiBase()（Supabase 函数，/api/... 都在它下面）
export const mainUrl = (siteUrl: string) => (appUrl() || siteUrl).replace(/\/$/, "");
export const redirectUri = (_siteUrl?: string) => `${apiBase()}/api/google/callback`;
const b64 = (s: string) => Buffer.from(s).toString("base64url");

// ---------- 连接自己的 Gmail ----------
export async function authUrl(siteUrl: string, userId: number, gmail: string, appCal: number) {
  const c = clientCredentials();
  if (!c) throw new Error("App 还没设定 Google 登录（Supabase 函数密钥 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET）");
  const g = gmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g)) throw new Error("请输入正确的 Gmail 地址");
  const ts = String(Date.now());
  // 每一次连接记一笔（版本 +1：比较旧、还没完成的连接失效）；回调只能用自己这一笔
  const att = await db.startOAuthAttempt(userId, g, appCal);
  const state = `${ts}.${userId}.${b64(g)}.${appCal}.${att}.${await sign(`oauth2:${ts}:${userId}:${g}:${appCal}:${att}`)}`;
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    client_id: c.id, redirect_uri: redirectUri(siteUrl), response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent", login_hint: g, state,
  }).toString();
  return u.toString();
}

async function tokenRequest(params: Record<string, string>) {
  db.assertNoTx("Google 登录");
  const res = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === "invalid_grant") throw new Error("Google 授权已失效，请到「设置」重新连接 Google 日历");
    throw new Error(`Google 登录失败：${data.error_description || data.error || res.status}`);
  }
  return data;
}

/** Google 授权完成后回到这里。只接受用户填的那个 Gmail。 */
export async function handleCallback(url: URL) {
  const err = url.searchParams.get("error");
  if (err) throw new Error(err === "access_denied" ? "你取消了 Google 授权" : `Google 授权失败：${err}`);
  const [ts, uid, g64, cal, att, sig] = (url.searchParams.get("state") || "").split(".");
  const userId = Number(uid), appCal = Number(cal), attemptId = Number(att);
  const gmail = g64 ? Buffer.from(g64, "base64url").toString() : "";
  const expired = "连接已过期，请重新按「连接 Google 日历」";
  if (!ts || !userId || !appCal || !attemptId || !(await verify(`oauth2:${ts}:${userId}:${gmail}:${appCal}:${attemptId}`, sig || "")) || Date.now() - Number(ts) > 15 * 60_000)
    throw new Error(expired);
  // 已经失效（中断了、或之后又按了一次连接）→ 不去换 token（不会产生新的授权）
  const a0: any = await db.getOAuthAttempt(attemptId);
  if (!a0 || a0.status !== "started" || Number(a0.gen) !== Number(a0.cur_gen) || Number(a0.user_id) !== userId) throw new Error(expired);
  const c = clientCredentials();
  if (!c) throw new Error("App 还没设定 Google 登录");
  let tok: any;
  try {
    tok = await tokenRequest({
      code: url.searchParams.get("code") || "", client_id: c.id, client_secret: c.secret,
      redirect_uri: redirectUri(), grant_type: "authorization_code",
    });
  } catch (e) { await db.finishAttempt(attemptId, "failed").catch(() => {}); throw e; } // 没拿到 token：只记失败
  // 拿到的 token（撤销用 refresh token；没有就用 access token：撤销哪一个都会撤销整个授权）
  const token = String(tok.refresh_token || tok.access_token || "");
  let chosen = "";
  try { chosen = String(JSON.parse(Buffer.from(String(tok.id_token).split(".")[1], "base64url").toString()).email || "").toLowerCase(); } catch {}
  /** 不存连结：这一次标成 status，token 排进撤销（同一个交易） */
  const reject = async (status: "failed" | "late_result_queued", source: string, msg: string, revoke = true): Promise<never> => {
    await db.tx(async () => {
      await db.finishAttempt(attemptId, status, ["started", "expired"]); // 已经被中断（expired）也一样：token 排进撤销
      if (revoke) await enqueueRevoke(token, chosen || gmail, source, attemptId);
    });
    throw new Error(msg);
  };
  if (chosen !== gmail) await reject("failed", "wrong_account", `你选了 ${chosen || "另一个帐号"}，但你填的是 ${gmail}。请重新连接，并在 Google 画面选择 ${gmail}`);
  if (!tok.refresh_token) await reject("failed", "no_refresh", "Google 没有给长期授权，请到 myaccount.google.com/permissions 移除本 App 后再连接一次", false);
  if (!String(tok.scope || "").includes("auth/calendar")) await reject("failed", "no_scope", "请在 Google 授权画面勾选「日历」权限", false);

  // 要连网络的部分（Google 上有没有这个日历）在交易外面先做
  const old0 = await db.getGoogleLink(userId);
  const probe: Link = { user_id: userId, gmail, refresh_token: tok.refresh_token, calendar_id: old0?.gmail === gmail ? old0.calendar_id : "" };
  tokenCache.set(probe.refresh_token, { token: tok.access_token, exp: Date.now() + (tok.expires_in ?? 3600) * 1000 });
  const calOk = !!probe.calendar_id && (await calendarExists(probe).catch(() => false));
  const lang = normLang((await db.getUser(userId))?.lang);

  // 交易：日历 → 授权版本 → 这一次连接；还有效、Gmail 和日历都没被别人连 → 存连结
  let out: { ok: true; link: Link } | { ok: false; status: "failed" | "late_result_queued"; msg: string };
  try {
    out = await db.tx(async () => {
      await db.lockCalendar(appCal);
      if (!(await db.lockAttemptValid(userId, attemptId))) {
        await db.finishAttempt(attemptId, "late_result_queued", ["started", "expired"]);
        await enqueueRevoke(token, gmail, "late_result", attemptId);
        return { ok: false as const, status: "late_result_queued" as const, msg: expired };
      }
      // 一个 Gmail 只能由一个人连接；一个 App 日历也只能有一个 Google 连结（两个人连同一个会互相复制、产生重复活动）
      const taken: any = await db.gmailLinkedBy(gmail, userId);
      const calTaken: any = await db.calendarSyncLink(appCal);
      if (taken || (calTaken && calTaken.user_id !== userId)) {
        await db.finishAttempt(attemptId, "failed");
        await enqueueRevoke(token, gmail, "taken", attemptId); // 同一个 Gmail 还有连结 → worker 不会撤销（会连别人的一起撤销）
        const who = taken || calTaken;
        return { ok: false as const, status: "failed" as const, msg: `这个日历已经由 ${who.name} 同步 ${calTaken?.gmail || gmail}，你不用再连接` };
      }
      const old = await db.getGoogleLink(userId);
      const link: Link = { user_id: userId, gmail, refresh_token: tok.refresh_token, calendar_id: old?.gmail === gmail && calOk ? old.calendar_id : gmail };
      // 直接同步这个 Gmail 的主日历（日历 ID = Gmail），不另外建立新日历
      if (old?.gmail !== gmail || old?.calendar_id !== link.calendar_id) await db.clearEventGoogle(userId); // 新日历 → 全部重新同步
      await db.saveGoogleLink(link);
      await db.setGoogleAppCalendar(userId, appCal); // 新连接：默认和自己的 App 日历同步
      if (!old || old.calendar_id !== link.calendar_id) await db.switchGoogleCalendar(userId, link.calendar_id, link.calendar_id === gmail ? gmail : desc(lang, "calendar"));
      await db.finishAttempt(attemptId, "committed");
      return { ok: true as const, link };
    });
  } catch (e: any) {
    // 存不进去（例如同一个 Gmail 刚好被别人连了、资料库有问题）→ token 不能丢：排进撤销，这一次记失败
    console.error("[Google 连接] 存连结失败", attemptId, e?.code || e?.message);
    try { await db.tx(async () => { await db.finishAttempt(attemptId, "failed", ["started", "expired"]); await enqueueRevoke(token, gmail, "save_failed", attemptId); }); }
    catch (e2: any) { console.error("[Google 连接] 排撤销也失败（token 没有存）", attemptId, e2?.message); }
    if (e?.code === "23505") throw new Error(`${gmail} 已经由别人连接到另一个日历`);
    throw e;
  }
  if (!out.ok) throw new Error(out.msg);
  return out.link;
}

const tokenCache = new Map<string, { token: string; exp: number }>();
async function accessToken(l: Link) {
  const hit = tokenCache.get(l.refresh_token);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const c = clientCredentials();
  if (!c) throw new Error("App 还没设定 Google 登录");
  const tok = await tokenRequest({ refresh_token: l.refresh_token, client_id: c.id, client_secret: c.secret, grant_type: "refresh_token" });
  tokenCache.set(l.refresh_token, { token: tok.access_token, exp: Date.now() + (tok.expires_in ?? 3600) * 1000 });
  return tok.access_token as string;
}
async function gfetch(l: Link, path: string, init: RequestInit = {}) {
  db.assertNoTx("Google 日历");
  const token = await accessToken(l);
  const go = () => fetch(`${API}/calendar/v3${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  // Google 一下子收到太多请求会回 403 / 429「Rate Limit Exceeded」：等一下再试（最多 4 次）
  let res = await go();
  for (let i = 0; i < 4 && (res.status === 429 || (res.status === 403 && /rate ?limit/i.test(await res.clone().text().catch(() => "")))); i++) {
    await new Promise((r) => setTimeout(r, 800 * 2 ** i + Math.random() * 400));
    res = await go();
  }
  return res;
}
async function gerror(res: Response) {
  const data: any = await res.json().catch(() => ({}));
  const msg = data?.error?.message || res.statusText;
  if (res.status === 401) return "Google 授权已失效，请到「设置」重新连接 Google 日历";
  if (res.status === 404) return `Google 日历上找不到（${msg}）`;
  return `Google 日历错误 ${res.status}：${msg}`;
}
async function calendarExists(l: Link) {
  return (await gfetch(l, `/calendars/${encodeURIComponent(l.calendar_id)}`)).ok;
}
async function createCalendar(l: Link, tz: string, lang: Lang) {
  const res = await gfetch(l, "/calendars", { method: "POST", body: JSON.stringify({ summary: desc(lang, "calendar"), timeZone: tz, description: desc(lang, "calDesc") }) });
  if (!res.ok) throw new Error(await gerror(res));
  return ((await res.json()) as any).id as string;
}

/** 读取这个 Gmail 的通讯录（只读）：每个联络人的名字和第一个电话 */

/** 取消连接：撤销授权（Google 日历上已同步的内容会保留） */
/**
 * 中断 Google 连结。停止推送通知（要连 Google）在交易外面先做；
 * 交易里一起：版本 +1、还没完成的连接失效、旧 token 排进撤销、删掉连结 → 之前开始的连接都不能再把连结存回来。
 */
export async function disconnect(userId: number) {
  const l0 = await db.getGoogleLink(userId);
  if (l0) await stopWatch(l0 as any).catch((e) => console.error("[中断] 停止推送", e?.message));
  const l: any = await db.tx(async () => {
    const link = await db.expireOAuthForDisconnect(userId);
    if (link) await enqueueRevoke(link.refresh_token, link.gmail, "disconnect", null, 0);
    await db.deleteGoogleLink(userId);
    return link;
  });
  if (l) tokenCache.delete(l.refresh_token);
}

// ---------- 活动内容（Google 同步和订阅链接共用） ----------
export const fmtShort = (iso: string, tz: string, lang: Lang = "en") =>
  new Date(iso).toLocaleString(LOCALES[lang], { timeZone: tz, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const dateOnly = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz }); // YYYY-MM-DD
export function addDays(ymd: string, n: number) {
  const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

/** 活动说明：成员、备注、每则留言（谁、什么时候）、照片链接。html=false 时输出纯文字（订阅链接用） */
export async function eventDescription(e: any, siteUrl: string, tz: string, html = true, lang: Lang = "en") {
  const link = (url: string, text: string) => (html ? `<a href="${url}">${text}</a>` : `${text}: ${url}`);
  const L = (k: string) => desc(lang, k);
  const feed = await db.eventFeed(e.id);
  const lines: string[] = [];
  // 负责人 = 建立的人
  const owner = e.creator_name || e.member_name;
  if (owner) lines.push(`👤 ${owner}`);
  // 模板自己加的栏位（例如「地点：KL」）
  if (e.extra) for (const [k, v] of extraLines(calTemplates(await db.getCalendar(e.calendar_id)).find((t: any) => t.id === e.template_id), e.extra)) lines.push(`${k}：${v}`);
  if (e.notes) lines.push(e.notes);
  if (e.url) lines.push(`🔗 ${html ? `<a href="${e.url}">${e.url}</a>` : e.url}`);
  const files = await db.listFiles(e.id);
  if (files.length) lines.push(`📎 ${files.map((f: any) => f.name).join("、")}`);
  const posts = feed.filter((f: any) => f.type !== "log");
  if (posts.length) {
    lines.push("", L("posts"));
    for (const f of posts as any[]) {
      const who = `${f.author || L("anon")} (${fmtShort(f.created_at, tz, lang)})`;
      if (f.type === "comment") lines.push(`• ${who}: ${f.body}`);
      else {
        const url = `${apiBase()}/api/p/${f.id}?s=${await photoSignature(f.id)}`;
        lines.push(`• ${who} ${L("uploaded")}${f.caption ? ": " + f.caption : ""} → ${link(url, L("view"))}`);
        if (f.comment_count) for (const c of await db.listComments({ photo_id: f.id })) lines.push(`    ↳ ${c.author || L("anon")} (${fmtShort(c.created_at, tz, lang)}): ${c.body}`);
      }
    }
  }
  return lines.join("\n");
}

/** 活动的提醒：开始前几分钟（Google 提醒和手机通知用同一套规则） */
export function reminderMinutesFor(e: any, tz: string): number[] {
  const out: number[] = [];
  if (Array.isArray(e.reminders)) {
    // 自订提醒（跟 TimeTree 一样：活动前几分钟 / 小时 / 天 / 周）；全天活动的「前 N 天」= 那天早上 9:00（跟 TimeTree 一样）
    const U: Record<string, number> = { min: 1, hour: 60, day: 1440, week: 10080 };
    for (const r of e.reminders) {
      let minutes = r.n * (U[r.u] || 0);
      if (e.all_day && (r.u === "day" || r.u === "week")) minutes -= 9 * 60;
      if (e.all_day && minutes < 0) minutes = 0;
      if (minutes >= 0 && minutes <= 40320 && !out.includes(minutes)) out.push(minutes);
    }
  } else if (e.remind) { // 旧的设定：前一天（全天活动 = 前一天早上 9:00）
    const minutes = e.all_day ? 15 * 60 : Math.round((new Date(e.start).getTime() - reminderAt(e.start, tz).getTime()) / 60000);
    if (minutes > 0 && minutes <= 40320) out.push(minutes);
  }
  return out;
}

async function buildGoogleEvent(e: any, siteUrl: string, s: Settings, lang: Lang) {
  const tz = (await db.calendarTz(e.calendar_id)) || s.timezone;
  const timing = e.all_day
    ? (() => {
        const sd = dateOnly(e.start, tz), ed = e.end ? dateOnly(e.end, tz) : sd;
        // 更新（PATCH）时要清掉另一种格式，否则「全天 ↔ 有时间」切换会同时有 date 和 dateTime → Google 400
        return { start: { date: sd, dateTime: null, timeZone: null }, end: { date: addDays(ed, 1), dateTime: null, timeZone: null } }; // Google 全天活动的结束日不含当天
      })()
    // 活动有自己的时区（例如纽约）→ Google 也用那个时区
    : { start: { dateTime: e.start, timeZone: e.time_zone || tz, date: null }, end: { dateTime: e.end || new Date(new Date(e.start).getTime() + 3600_000).toISOString(), timeZone: e.time_zone || tz, date: null } };
  const reminders: any = { useDefault: false, overrides: reminderMinutesFor(e, tz).map((minutes) => ({ method: "popup", minutes })) };
  return {
    summary: e.title,
    description: await eventDescription(e, siteUrl, tz, true, lang),
    ...timing,
    ...(e.label ? { colorId: db.googleColor(e.label) } : {}),
    reminders,
    location: e.location || null,
    extendedProperties: { private: { familyCalendarId: String(e.id) } },
    source: null, // 规则：Google 里只放照片连结和留言，不放「在 App 打开」的连结
    status: "confirmed",
  };
}

/** 每个人、每个行程用固定的活动 ID（只用 0-9 a-v），同时多次同步也不会重复建立 */
function googleIdFor(eventId: number, userId: number, secret: string) {
  return `fc${crypto.createHash("sha256").update(`${secret}:${userId}`).digest("hex").slice(0, 10)}e${eventId}`;
}

async function syncOne(l: Link, e: any, body: any, s: Settings) {
  let prev = await db.getEventGoogle(e.id, l.user_id);
  // 规则：已经连到 Google 某个活动的行程，只改那一个活动，不另外建立副本。
  // 这个人还没有对应、但别人已经连到一个 Google 活动，而这个人也打得开它（例如共享的日历）→ 直接用那一个
  if (!prev) {
    // 只用主日历里的（别的日历不写 → 会在主日历建立一个）
    for (const m of (await db.listEventGoogle(e.id)) as any[]) {
      if (m.user_id === l.user_id || !m.google_event_id || m.calendar_id !== l.calendar_id) continue;
      const r = await gfetch(l, `/calendars/${encodeURIComponent(m.calendar_id)}/events/${encodeURIComponent(m.google_event_id)}`);
      const ev: any = r.ok ? await r.json().catch(() => null) : null;
      if (ev && ev.status !== "cancelled") {
        await db.setEventGoogle(e.id, l.user_id, { google_event_id: m.google_event_id, calendar_id: m.calendar_id, etag: ev.etag ?? null });
        prev = await db.getEventGoogle(e.id, l.user_id);
        break;
      }
    }
  }
  // 只写主日历：还连在别的 Google 日历（例如 tlwcalender）的活动不写，那个日历完全不动；取消勾选它之后才写进主日历
  if (prev?.calendar_id && prev.calendar_id !== l.calendar_id) return { ok: true, skipped: true, otherCalendar: true };
  const gid = prev?.google_event_id || googleIdFor(e.id, l.user_id, s.secret);
  try {
    const json = JSON.stringify({ ...body, id: gid });
    // 更新时不送 status：送 "confirmed" 会把在 Google 上删掉的活动又救回来
    const { status: _status, source: _source, ...rest } = body;
    // 别人在 Google 建立的活动：「source」只有建立的人能改 → 不送
    const patchBody = prev && !String(gid).startsWith("fc") ? rest : { ...rest, source: body.source };
    // 这个人还没有对应（新的，或从回收站复原）：要送 confirmed，Google 上删过的那一笔才会救回来
    const patchJson = JSON.stringify(prev ? patchBody : body);
    const calId = prev?.calendar_id || l.calendar_id; // 已有的 → 在它原本的日历更新；新的 → 主日历
    const cal = encodeURIComponent(calId);
    // PATCH：只改 App 管的栏位，保留 Google 上其他资料（邀请的人、视讯会议、附件…）
    const put = () => gfetch(l, `/calendars/${cal}/events/${encodeURIComponent(gid)}`, { method: "PATCH", body: patchJson });
    let res = await put();                                   // 已存在 → 更新
    // 还是被拒绝（例如别人邀请的活动）：只改任何人都能改的（颜色、提醒、网站的对应）
    if (res.status === 403 && /creator of the event|organizer/i.test(String((await res.clone().json().catch(() => ({})))?.error?.message || ""))) {
      const minimal = { colorId: body.colorId ?? null, reminders: body.reminders, extendedProperties: body.extendedProperties };
      res = await gfetch(l, `/calendars/${cal}/events/${encodeURIComponent(gid)}`, { method: "PATCH", body: JSON.stringify(minimal) });
    }
    // 原本的 Google 活动（不是 App 建立的）找不到了：不再建立一个新的（规则：不复制）
    if ((res.status === 404 || res.status === 410) && prev && !String(gid).startsWith("fc")) throw new Error("Google 上找不到原本的活动，没有另外建立");
    if (res.status === 404 || res.status === 410) {
      res = await gfetch(l, `/calendars/${cal}/events`, { method: "POST", body: json }); // 不存在 → 建立
      if (res.status === 409) res = await put();             // 别的同步刚建立了 → 改成更新
    }
    if (!res.ok) throw new Error(await gerror(res));
    const saved: any = await res.json().catch(() => ({}));
    if (saved.status === "cancelled") {
      // 这个人已经在 Google 删掉了 → App 也删掉（和其他人 Google 里的副本）
      const others = (await db.listEventGoogle(e.id)).filter((m: any) => m.user_id !== l.user_id);
      if (await db.deleteEvent(e.id)) {
        await deleteGoogleEvents(others as any);
      }
      return { ok: true, deleted: true };
    }
    // 记住我们写入的版本：之后从 Google 读回时，看到同一个版本就知道是自己写的，不会当成别人修改
    await db.setEventGoogle(e.id, l.user_id, { google_event_id: gid, calendar_id: calId, etag: saved.etag ?? null });
    await db.removePendingDelete(l.user_id, calId, gid); // 从回收站复原的：之前排着要删的那一笔不要再删
    await clearSyncError(l.user_id, e.id);
    return { ok: true };
  } catch (err: any) {
    const error = String(err?.message || err);
    await db.setEventGoogle(e.id, l.user_id, { google_event_id: gid, error }).catch(() => {});
    console.error(`[Google 日历] 行程 #${e.id} → ${l.gmail} 同步失败：${error}`);
    // Google 说「太多请求」：之后会自动再试，不用通知
    await reportSyncError(l, `「${e.title}」${error}`, e.id);
    return { ok: false, error };
  }
}

// 双向同步（和原本的 Shared Calendar 一样）：App 的新增、修改、删除会写进 Google 日历
export const WRITE_TO_GOOGLE = true;

/** 把一个行程写入/更新到每个已连接的人的 Google 日历（onlyUserId：只同步某个人） */
export async function syncEvent(eventId: number, siteUrl: string, onlyUserId?: number, exceptUserId?: number) {
  if (!WRITE_TO_GOOGLE) return { skipped: true };
  const e = await db.getEvent(eventId);
  if (!e || e.deleted_at) return { skipped: true }; // 在回收站里的不同步
  // 只同步到「选了这个 App 日历」的人的 Google 日历
  const links = (await db.listGoogleLinks()).filter((l: any) => (!onlyUserId || l.user_id === onlyUserId) && l.user_id !== exceptUserId
    && l.app_calendar_id != null && l.app_calendar_id === e.calendar_id);
  if (!links.length) return { skipped: true };
  const s = await getSettings();
  // 每个人的 Google 日历用他自己的语言写说明
  const bodies = new Map<Lang, any>();
  const results = await Promise.all(links.map(async (l: any) => {
    const lang = normLang((await db.getUser(l.user_id))?.lang);
    if (!bodies.has(lang)) bodies.set(lang, await buildGoogleEvent(e, siteUrl, s, lang));
    return syncOne(l, e, bodies.get(lang), s);
  }));
  const failed = results.filter((r) => !r.ok) as any[];
  return failed.length ? { ok: false, error: failed[0].error } : { ok: true };
}

/** 行程被删除前先取对应，删除后再删掉每个人 Google 日历上的那一笔。
 *  先记下「要删」，删成功才拿掉：失败（例如 Google 说太多请求）会自动再试，读取 Google 时也会略过它，不会被读回 App */
export async function deleteGoogleEvents(mappings: { user_id: number; google_event_id: string; calendar_id?: string | null }[]) {
  if (!WRITE_TO_GOOGLE || !mappings.length) return;
  const links = new Map((await db.listGoogleLinks()).map((l: any) => [l.user_id, l]));
  const rows = mappings.filter((m) => links.has(m.user_id) && m.google_event_id)
    .map((m) => ({ user_id: m.user_id, calendar_id: m.calendar_id || (links.get(m.user_id) as any).calendar_id, google_event_id: m.google_event_id }));
  await db.addPendingDeletes(rows);
  for (const r of rows) await deleteOneFromGoogle(links.get(r.user_id), r);
}
async function deleteOneFromGoogle(l: any, r: { user_id: number; calendar_id: string; google_event_id: string }) {
  try {
    const res = await gfetch(l, `/calendars/${encodeURIComponent(r.calendar_id)}/events/${encodeURIComponent(r.google_event_id)}`, { method: "DELETE" });
    if (res.ok || res.status === 404 || res.status === 410) { await db.removePendingDelete(r.user_id, r.calendar_id, r.google_event_id); return true; }
    const err = await gerror(res);
    console.error("[Google 日历] 删除失败，之后再试：", err);
    await db.failPendingDelete(r.user_id, r.calendar_id, r.google_event_id, err);
  } catch (err: any) {
    console.error("[Google 日历] 删除失败，之后再试：", err);
    await db.failPendingDelete(r.user_id, r.calendar_id, r.google_event_id, String(err?.message || err)).catch(() => {});
  }
  return false;
}
/** 之前从 Google 删不掉的再试一次 */
export async function retryPendingDeletes(userId: number | null = null, deadline = Date.now() + 10_000) {
  const links = new Map((await db.listGoogleLinks()).map((l: any) => [l.user_id, l]));
  let done = 0;
  for (const r of (await db.listPendingDeletes(userId)) as any[]) {
    if (Date.now() > deadline) break;
    const l = links.get(r.user_id);
    if (!l) { await db.removePendingDelete(r.user_id, r.calendar_id, r.google_event_id); continue; } // 已经取消连接
    if (await deleteOneFromGoogle(l, r)) done++;
  }
  return done;
}

/** 只读检查一个 Google 日历：每一笔活动在 App 里是对应到活动 / 双胞胎 / 已删除的活动 / 没有对应。只读 Google，结果存进 sync_audit */
export async function auditGoogleCalendar(userId: number, index: number) {
  const l: any = (await db.listGoogleLinks()).find((x: any) => x.user_id === userId);
  if (!l) throw new Error("找不到 Google 连结");
  const cal: any = (await db.listGoogleCals(userId)).filter((c: any) => c.enabled)[index];
  if (!cal) return { done: true };
  const tz = (await getSettings()).timezone;
  const known = new Map<string, any>((await db.listCalMappings(userId, cal.calendar_id)).map((m: any) => [m.google_event_id, m]));
  const twins = new Map<string, any>((await db.listTwins(userId, cal.calendar_id)).map((t: any) => [t.google_event_id, t]));
  const timeMin = new Date(Math.max(SYNC_FROM, Date.now() - WINDOW_PAST_DAYS * 86400_000)).toISOString();
  const timeMax = new Date(Date.now() + WINDOW_AHEAD_DAYS * 86400_000).toISOString();
  let pageToken: string | null = null, n = 0;
  do {
    const q = new URLSearchParams({ maxResults: "2500", singleEvents: "true", timeMin, timeMax });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await gfetch(l, `/calendars/${encodeURIComponent(cal.calendar_id)}/events?${q}`);
    if (!res.ok) throw new Error(await gerror(res));
    const data: any = await res.json();
    const rows: any[] = [];
    for (const ev of data.items || []) {
      if (ev.status === "cancelled") continue;
      const g = fromGoogle(ev, tz, false), m = known.get(ev.id), tw = twins.get(ev.id);
      const eid = m?.event_id ?? tw?.event_id ?? null;
      const e: any = eid ? await db.getEvent(eid) : null;
      const status = m ? (e && !e.deleted_at ? "mapped" : "mapped_deleted") : tw ? "twin" : "unmapped";
      rows.push({ cal: cal.calendar_id, gid: ev.id, title: g.title, start: g.start, end: g.end, all_day: g.all_day, app_event_id: eid, status });
    }
    await db.auditSave(rows); n += rows.length;
    pageToken = data.nextPageToken || null;
  } while (pageToken);
  return { calendar: cal.calendar_id, events: n };
}

// ======================= 从 Google 日历读回来 =======================

const LABEL_IDS = new Set(Object.keys(db.LABELS));
/** Google 活动的说明可能是 HTML，转成纯文字 */
function plainText(html: string | undefined) {
  if (!html) return null;
  const t = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_, href, text) => (text && text !== href ? `${text} ${href}` : href))
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return t.replace(/\n{3,}/g, "\n\n").trim() || null;
}
/** Google 活动 → App 行程的栏位 */
function fromGoogle(ev: any, tz: string, withNotes: boolean) {
  const allDay = !!ev.start?.date;
  let start: string, end: string | null;
  if (allDay) {
    start = wallToUtc(ev.start.date, 0, 0, tz).toISOString();
    const lastDay = addDays(ev.end?.date || ev.start.date, -1); // Google 全天活动的结束日不含当天
    end = lastDay > ev.start.date ? wallToUtc(lastDay, 23, 59, tz).toISOString() : null;
  } else {
    start = new Date(ev.start.dateTime).toISOString();
    end = ev.end?.dateTime ? new Date(ev.end.dateTime).toISOString() : null;
  }
  const out: any = { title: (ev.summary || "(无标题)").slice(0, 300), start, end, all_day: allDay, label: LABEL_IDS.has(String(ev.colorId)) ? String(ev.colorId) : null };
  if (withNotes) {
    const extra = (ev.attachments || []).map((a: any) => `📎 ${a.title || "附件"}: ${a.fileUrl}`);
    const loc = ev.location ? [`📍 ${ev.location}`] : [];
    const notes = [plainText(ev.description), ...loc, ...extra].filter(Boolean).join("\n");
    out.notes = notes ? notes.slice(0, 5000) : null;
  }
  return out;
}

/** 列出这个人 Google 帐号里的日历（让他选要导入哪一个） */
export async function listGoogleCalendars(userId: number) {
  const l = await db.getGoogleLink(userId);
  if (!l) throw new Error("你还没连接 Google 日历");
  const res = await gfetch(l, "/users/me/calendarList?minAccessRole=reader&maxResults=250");
  if (!res.ok) throw new Error(await gerror(res));
  const data: any = await res.json();
  return (data.items || [])
    .filter((c: any) => !String(c.id).includes("#holiday@") && ["owner", "writer"].includes(c.accessRole))
    .map((c: any) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: !!c.primary, current: c.id === l.calendar_id }));
}

/** 改成和另一个 Google 日历双向同步（例如「拍摄」）。之后由 pull 读入它的活动，由 sync-all 写入 App 的活动 */
export async function switchSyncCalendar(userId: number, calendarId: string) {
  const l = await db.getGoogleLink(userId);
  if (!l) throw new Error("你还没连接 Google 日历");
  if (calendarId === l.calendar_id) return { id: calendarId, name: (l as any).calendar_name || calendarId, unchanged: true }; // 已经在同步这个日历
  const res = await gfetch(l, `/users/me/calendarList/${encodeURIComponent(calendarId)}`);
  if (!res.ok) throw new Error(await gerror(res));
  const c: any = await res.json();
  if (!["owner", "writer"].includes(c.accessRole)) throw new Error("这个日历没有修改权限，不能双向同步");
  const name = c.summaryOverride || c.summary || calendarId;
  await stopWatch(l as any);
  await db.switchGoogleCalendar(userId, calendarId, name);
  return { id: calendarId, name };
}


/**
 * 双向同步：读取某人 Google「共享日历」里的变更，写回 App
 * - 在 Google 新增的活动 → 新增到 App
 * - 在 Google 改了标题 / 时间 / 颜色 → 更新 App（备注、留言、照片仍在 App 里改）
 * - 在 Google 删除 → App 里也删除（连同留言、照片），其他人的 Google 日历也会删除
 */
export async function pullFromGoogle(userId: number, siteUrl: string, opts: { minSeconds?: number; deadline?: number } = {}) {
  const minSeconds = opts.minSeconds ?? 60;
  if (minSeconds > 0 && !(await db.claimPull(userId, minSeconds))) return { skipped: true };
  // 同一时间只读一次；正在读的时候收到新通知 → 读完再读一遍
  await db.requestPull(userId);
  if (!(await db.takePullLease(userId))) return { skipped: true, busy: true };
  const deadline = opts.deadline ?? Date.now() + 20_000;
  const total: any = { ok: true, created: 0, updated: 0, deleted: 0, done: false };
  let released = false;
  try {
    for (;;) {
      await db.clearPullAgain(userId);
      const r: any = await pullOnce(userId, siteUrl, deadline);
      if (!r.ok) return r;
      total.created += r.created; total.updated += r.updated; total.deleted += r.deleted; total.done = r.done;
      if (!r.done || Date.now() > deadline) return total; // 还没读完 → 下次继续
      if (await db.releasePullLease(userId)) { released = true; return total; }
    }
  } finally {
    if (!released) await db.releasePullLease(userId, true);
  }
}

// 这个 Gmail 能修改的日历：自己的 + 别人共享过来、有修改权限的（例如公司共用的日历 共享给 tlwsalesmsg）
// 不包括节日、生日、联系人这类特殊日历
async function ownedCalendars(l: Link) {
  const out: { id: string; name: string; primary: boolean; color?: string | null; shared?: boolean }[] = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ minAccessRole: "writer", maxResults: "250" });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await gfetch(l, `/users/me/calendarList?${q}`);
    if (!res.ok) throw new Error(await gerror(res));
    const data: any = await res.json();
    for (const c of data.items || []) {
      if (c.deleted || String(c.id).includes("#")) continue; // 节日 / 生日 / 联系人 / 周数
      out.push({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: !!c.primary || c.id === l.calendar_id, color: c.backgroundColor || null, shared: !!c.accessRole && c.accessRole !== "owner" });
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  if (!out.some((c) => c.id === l.calendar_id)) out.unshift({ id: l.calendar_id, name: l.gmail, primary: true });
  return out;
}

/** 「设置」里的日历清单（勾选要同步哪些） */
export async function listSyncCalendars(userId: number) {
  const l: any = await db.getGoogleLink(userId);
  if (!l) return [];
  await refreshCalendars(l).catch((e) => console.error(e));
  return (await db.listGoogleCals(userId)).map((c: any) => ({
    id: c.calendar_id, name: c.name || c.calendar_id, enabled: !!c.enabled, primary: c.calendar_id === l.calendar_id,
  })).sort((a: any, b: any) => Number(b.primary) - Number(a.primary) || String(a.name).localeCompare(String(b.name)));
}
// 把 Google 上的日历清单记下来：新日历 → 默认勾选；在 Google 删掉的日历 → 拿掉
async function refreshCalendars(l: any, unlinked?: number[]) {
  const cals = await ownedCalendars(l);
  const known = new Map((await db.listGoogleCals(l.user_id)).map((c: any) => [c.calendar_id, c]));
  for (const c of cals) if (!known.has(c.id) || (known.get(c.id) as any).name !== c.name || (known.get(c.id) as any).color !== (c.color ?? null))
    await db.upsertGoogleCal(l.user_id, c.id, c.name, c.color ?? null, !(c.shared && !known.has(c.id))); // 共享过来的新日历：先不勾，管理员自己选
  for (const id of known.keys()) if (!cals.some((c) => c.id === id) && id !== l.calendar_id) {
    // 这个日历在 Google 不见了 → 只拿掉对应（App 的活动、照片、留言全部保留；之后会写进主日历）
    await stopCalWatch(l, known.get(id));
    unlinked?.push(...(await db.forgetGoogleCalendar(l.user_id, id)));
    await db.removeGoogleCal(l.user_id, id);
  }
  await db.applyCalendarColors(l.user_id); // 没有自己颜色的行程 → 用 Google 日历本身的颜色（和 Google 上看到的一样）
  return db.listGoogleCals(l.user_id);
}

/** 勾选 / 取消勾选某个日历。取消：只拿掉那个日历的对应，App 的活动全部保留（之后写进主日历）；那个 Google 日历完全不动 */
export async function setCalendarEnabled(userId: number, calendarId: string, enabled: boolean) {
  const l: any = await db.getGoogleLink(userId);
  if (!l) throw new Error("你还没连接 Google 日历");
  if (calendarId === l.calendar_id && !enabled) throw new Error("主日历一定要同步（App 新增的行程会写进这里）");
  const cal = (await db.listGoogleCals(userId)).find((c: any) => c.calendar_id === calendarId);
  if (!cal) throw new Error("找不到这个日历");
  let unlinked: number[] = [];
  if (!enabled) {
    await stopCalWatch(l, cal);
    unlinked = await db.forgetGoogleCalendar(userId, calendarId);
  }
  await db.setCalEnabled(userId, calendarId, enabled); // 重新勾选 → 下次读取会全部重新读入
  return { ok: true, unlinked };
}

async function pullOnce(userId: number, siteUrl: string, deadline: number) {
  const l: any = await db.getGoogleLink(userId);
  if (!l?.calendar_id || !l.app_calendar_id) return { ok: false, skipped: true }; // 还没选 App 日历：不读入
  let user: any = await db.getUser(userId);
  if (user?.link_owner) user = await db.getUser(user.link_owner); // 同步帐号 → 用主人的名字
  const ctx = {
    l, userId, siteUrl, deadline,
    who: `${user?.name || l.gmail} · Google`,
    settings: await getSettings(),
    created: 0, updated: 0, deleted: 0,
    touched: new Set<number>(),    // 在 Google 修改的 → 推给其他人
    createdIds: new Set<number>(), // 在 Google 新增的 → 推给其他人
  };
  let done = true;
  try {
    const unlinked: number[] = [];
    const cals = (await refreshCalendars(l, unlinked)).filter((c: any) => c.enabled)
      .sort((a: any, b: any) => Number(b.calendar_id === l.calendar_id) - Number(a.calendar_id === l.calendar_id)); // 主日历先读
    // 一个一个日历读（同时读的话，两个日历里一样的活动可能被同时建立两次）
    for (const cal of cals) {
      if (Date.now() > deadline) { done = false; break; }
      if (!(await pullCalendar(ctx, cal))) { done = false; break; } // 还没读完 → 下次继续
    }
    if (done) await db.setLinkSync(userId, { sync_token: "multi" }); // 旧栏位：标记已读过
    await db.applyCalendarColors(userId); // 刚读进来的行程也用日历颜色
    // 推给其他人的 Google 日历（这个人的 Google 本来就有这一笔，不用再写，否则会重复）
    for (const id of ctx.createdIds) { if (Date.now() > deadline + 8_000) break; await syncEvent(id, siteUrl, undefined, userId); }
    for (const id of ctx.touched) { if (Date.now() > deadline + 8_000) break; await syncEvent(id, siteUrl, undefined, userId); }
    for (const id of unlinked) { if (Date.now() > deadline + 8_000) break; await syncEvent(id, siteUrl, userId); await pause(250); } // 日历不见了 → 写进主日历
    await clearSyncError(userId);
    return { ok: true, created: ctx.created, updated: ctx.updated, deleted: ctx.deleted, done };
  } catch (err: any) {
    console.error(`[Google 日历] 从 ${l.gmail} 读取失败：`, err?.message || err);
    await reportSyncError(l, String(err?.message || err));
    return { ok: false, error: String(err?.message || err) };
  }
}

// Schedule Mode：只读「过去 2 个月 ～ 未来 1 年」的行程（不用从好几年前的历史开始读），重复行程展开成每一次。
// 每一轮把这段时间的行程完整读一遍（可分几次读完），读完后：这段时间里 Google 已经没有的 → 从 App 拿掉（Google 不动）。
const WINDOW_PAST_DAYS = 60, WINDOW_AHEAD_DAYS = 365;
const SYNC_FROM = Date.parse("2026-10-01T00:00:00+08:00"); // 只导入 2026 年 10 月以后的活动
const W = "w2|"; // sync_token 格式：w2|<这一轮开始的时间>|<读到哪一页>（读完 = 没有页）

/** 读取一个 Google 日历；这一轮读完回传 true，还没读完（时间到了）回传 false，下次从同一页继续 */
async function pullCalendar(ctx: any, cal: any) {
  const { l, userId, deadline, who } = ctx;
  const calId: string = cal.calendar_id;
  const tz = ctx.settings.timezone;
  const saved: string = cal.sync_token || "";
  const ownPrefix = googleIdFor(0, userId, ctx.settings.secret).slice(0, -1); // App 写进 Google 的活动 ID 开头
  // 以前的读法读进来、但 Google 上已经不是这样的（例如重复行程只有第一次）→ 这一轮读完后会自动拿掉，不用先清空
  const parts = saved.startsWith(W) ? saved.slice(W.length).split("|") : [];
  const resume = parts.length === 2 && parts[1] !== "";
  const passStart = resume ? Number(parts[0]) : Date.now();
  let pageToken: string | null = resume ? parts[1] : null;
  const timeMin = new Date(Math.max(SYNC_FROM, passStart - WINDOW_PAST_DAYS * 86400_000)).toISOString();
  const timeMax = new Date(passStart + WINDOW_AHEAD_DAYS * 86400_000).toISOString();
  const known = new Map<string, any>((await db.listCalMappings(userId, calId)).map((m: any) => [m.google_event_id, m]));
  const twins = new Map<string, any>((await db.listTwins(userId, calId)).map((t: any) => [t.google_event_id, t])); // 另一个日历已经有一样的 → 不重复显示
  const pendingDel = await db.pendingDeleteIds(userId, calId); // App 已经删掉、Google 还没删成功的 → 不要读回来
  for (;;) {
    const q = new URLSearchParams({ maxResults: "2500", singleEvents: "true", timeMin, timeMax }); // 一次最多 2500 笔：少几趟来回，比较快
    if (pageToken) q.set("pageToken", pageToken);
    await db.extendPullLease(userId); // 还在读 → 锁延长，别的同步不会同时开始
    const res = await gfetch(l, `/calendars/${encodeURIComponent(calId)}/events?${q}`);
    if (res.status === 404) return true; // 日历刚被删掉，下次清单会拿掉
    if ((res.status === 400 || res.status === 410) && pageToken) { pageToken = null; continue; } // 页码失效 → 这一轮重来
    if (!res.ok) throw new Error(await gerror(res));
    const data: any = await res.json();
    const seen: string[] = [];
    for (const ev of data.items || []) {
      if (ev.status === "cancelled") continue;
      if (pendingDel.has(ev.id)) continue;
      seen.push(ev.id);
      const map = known.get(ev.id);
      if (map) {
        if (map.etag && map.etag === ev.etag) continue; // 没有改过
        const cur = await db.getEvent(map.event_id);
        if (!cur) continue;
        const g = fromGoogle(ev, tz, false);
        const diff: any = {};
        for (const k of ["title", "start", "end"]) if ((g as any)[k] !== (cur as any)[k] && !(g[k] == null && cur[k] == null)) diff[k] = (g as any)[k];
        // 颜色：App 有 20 种，Google 只有 11 种 → 对应到同一个 Google 颜色就算没改
        if ((g.label ?? null) !== (db.googleColor(cur.label) ?? null)) {
          // 在 Google 换了颜色 → 换成网站里同一个颜色的标签
          const lab = labelForGoogleColor(await labelsOf(cur.calendar_id), g.label);
          diff.label = lab ? lab.color : g.label;
          await db.setEventExtra(map.event_id, { label_id: lab ? lab.id : null });
        }
        if (g.all_day !== !!cur.all_day) diff.all_day = g.all_day;
        await db.setEventGoogle(map.event_id, userId, { google_event_id: ev.id, calendar_id: calId, etag: ev.etag });
        if (Object.keys(diff).length) { await db.updateEvent(map.event_id, diff, who); ctx.touched.add(map.event_id); ctx.updated++; }
        continue;
      }
      // 双胞胎（2026-11-28 手动合并过一次的）：App 不重复显示（Google 不动）；这一笔在 Google 被改得不一样了 → 才显示。以后新的不会自动合并
      const tw = twins.get(ev.id);
      if (tw) {
        if (tw.etag && tw.etag === ev.etag) continue;
        if (await db.sameAsEvent(tw.event_id, fromGoogle(ev, tz, false))) { await db.addTwin(userId, calId, ev.id, tw.event_id, ev.etag); continue; }
        await db.removeTwin(userId, calId, ev.id); twins.delete(ev.id);
      }
      // 本来就是 App 写进 Google 的行程，只是对应不见了 → 接回去（不重复建立）
      const own = ev.extendedProperties?.private?.familyCalendarId;
      const ownEv: any = own ? await db.getEvent(Number(own)) : null;
      if (own && String(ev.id).startsWith(ownPrefix) && ownEv && !ownEv.deleted_at) {
        await db.setEventGoogle(Number(own), userId, { google_event_id: ev.id, calendar_id: calId, etag: ev.etag });
        known.set(ev.id, { event_id: Number(own), etag: ev.etag });
        continue;
      }
      // 再确认一次：另一次同步刚好已经建立了这一笔 → 接上，不要重复建立
      const dup: any = await db.findGoogleMapping(userId, calId, ev.id);
      if (dup) { known.set(ev.id, { event_id: dup.event_id, etag: dup.etag }); continue; }
      // 没有对应：是在 Google 新增的 → 放进他选的 App 日历
      const fg = fromGoogle(ev, tz, true);
      // App 已经有一模一样的（例如 Google 上旧的重复行程、另一个 Google 帐号的同一笔）→ 当作双胞胎，不重复显示
      const sib = await db.findSeriesTwin(l.app_calendar_id, fg as any, calId);
      if (sib) { await db.addTwin(userId, calId, ev.id, sib, ev.etag); twins.set(ev.id, { event_id: sib, etag: ev.etag }); continue; }
      // Google 上的颜色 → 自动套用网站里同一个颜色的标签
      const lab = labelForGoogleColor(await labelsOf(l.app_calendar_id), fg.label);
      const e = await db.createEvent({ ...fg, ...(lab ? { label: lab.color } : {}), remind: true, calendar_id: l.app_calendar_id }, who);
      if (lab) await db.setEventExtra(e.id, { label_id: lab.id });
      await db.setEventGoogle(e.id, userId, { google_event_id: ev.id, calendar_id: calId, etag: ev.etag });
      known.set(ev.id, { event_id: e.id, etag: ev.etag });
      ctx.createdIds.add(e.id);
      ctx.created++;
    }
    await db.markGoogleSeen(userId, calId, seen);
    if (data.nextPageToken) {
      pageToken = data.nextPageToken;
      if (Date.now() > deadline) { await db.setCalSync(userId, calId, `${W}${passStart}|${pageToken}`); return false; } // 下次从这一页继续
      continue;
    }
    // 这一轮读完：这段时间里 Google 已经没有的（被删掉、移到别的时间、换到别的日历）→ 从 App 拿掉
    for (const { event_id } of await db.unseenGoogleEvents(userId, calId, new Date(passStart), timeMin, timeMax)) {
      // 在 Google 删除了 → App 也删除，并删掉其他人 Google 日历里的那一笔（和原本一样）
      const others = (await db.listEventGoogle(event_id)).filter((m: any) => m.user_id !== userId);
      if (await db.deleteEvent(event_id)) {
        await deleteGoogleEvents(others as any);
        ctx.touched.delete(event_id); ctx.createdIds.delete(event_id);
        ctx.deleted++;
      }
    }
    await db.setCalSync(userId, calId, `${W}${passStart}|`);
    return true;
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SYNC_ALL_UNTIL = "2029-12-31";
/** 把今天到 2029-12-31、还没写进这个人 Google 的活动写进去（没有对应的 → 主日历）。
 *  一个一个来，每个之间停一下；Google 说太多请求就等一下再试。时间到了还没做完 → done: false，再呼叫一次会接着做 */
export async function syncAll(userId: number, siteUrl: string, opts: { deadline?: number; gapMs?: number; waitMs?: number } = {}) {
  const deadline = opts.deadline ?? Date.now() + 45_000, gap = opts.gapMs ?? 300, wait = opts.waitMs ?? 8_000;
  const l: any = await db.getGoogleLink(userId);
  if (!l?.app_calendar_id) throw new Error("这个日历还没连接 Google 日历");
  await retryPendingDeletes(userId, Math.min(deadline, Date.now() + 10_000));
  const tz = (await getSettings()).timezone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const from = wallToUtc(today, 0, 0, tz).toISOString(), to = wallToUtc(addDays(SYNC_ALL_UNTIL, 1), 0, 0, tz).toISOString();
  const ids = await db.eventsNeedingGoogle(userId, l.app_calendar_id, from, to, l.calendar_id);
  let ok = 0, failed = 0, lastError = "", rateLimited = false;
  for (const id of ids) {
    if (Date.now() > deadline) break;
    let res: any = await syncEvent(id, siteUrl, userId);
    // 403 / 429 Rate Limit：等一下再试（最多 3 次）
    for (let i = 0; i < 3 && !res.ok && /rate ?limit|quota|太多/i.test(String(res.error || "")) && Date.now() + wait < deadline; i++) {
      await pause(wait * (i + 1));
      res = await syncEvent(id, siteUrl, userId);
    }
    if (res.ok || res.skipped) ok++;
    else { failed++; lastError = res.error; if (/rate ?limit|quota/i.test(String(res.error))) { rateLimited = true; break; } } // 还是太多 → 先停，下次再接着做
    await pause(gap);
  }
  const left = (await db.eventsNeedingGoogle(userId, l.app_calendar_id, from, to, l.calendar_id)).length;
  return { from: today, to: SYNC_ALL_UNTIL, total: ids.length, ok, failed, left, lastError, rateLimited, done: left === 0 };
}

/** 自动重试：之前同步到 Google 失败的行程再试一次 */
/** 一次同步很多活动：一个一个来，每个之间停一下，Google 才不会说「太多请求」；时间到了没做完的会由自动重试接手 */
export async function syncQueue(eventIds: number[], siteUrl: string, deadline = Date.now() + 120_000) {
  for (const id of eventIds) {
    if (Date.now() > deadline) break;
    await syncEvent(id, siteUrl).catch((e) => console.error(e));
    await new Promise((r) => setTimeout(r, 150));
  }
}
export async function retryFailedSyncs(siteUrl: string, userId: number | null = null, deadline = Date.now() + 10_000) {
  let fixed = 0;
  for (const m of await db.listFailedSyncs(userId)) {
    if (Date.now() > deadline) break;
    const r: any = await syncEvent(m.event_id, siteUrl, m.user_id).catch(() => null);
    if (r?.ok) fixed++;
  }
  return fixed;
}

/** 日历的标签（读一次记住 1 分钟） */
const labelCache = new Map<number, { at: number; labels: any[] }>();
async function labelsOf(calendarId: number | null) {
  if (!calendarId) return [];
  const c = labelCache.get(calendarId);
  if (c && Date.now() - c.at < 60_000) return c.labels;
  const labels = calLabels(await db.getCalendar(calendarId));
  labelCache.set(calendarId, { at: Date.now(), labels });
  return labels;
}

/** Google 那边暂时的问题（伺服器忙、太多请求、网络断线）：下一次会自己好，不用通知 */
export const isTransientGoogleError = (msg: string) =>
  /\b(429|500|502|503|504)\b|backend error|rate ?limit|quota|timed? ?out|network|fetch failed|connection|ECONNRESET/i.test(msg);
export const SYNC_FAILS_BEFORE_NOTICE = 3; // 连续失败 3 次（约 1.5 小时）才通知

/** Google 同步出错 → 通知连接 Google 的人。
 *  读取 Google：连续失败 3 次才通知；之后读取成功 → 通知自动删掉。
 *  写入单一活动：暂时的问题不通知（之后会自动再试）；那个活动之后同步成功 → 通知自动删掉。 */
async function reportSyncError(l: { user_id: number; gmail: string }, msg: string, eventId: number | null = null) {
  try {
    if (eventId == null) {
      const key = `syncfail:${l.user_id}`;
      const n = Number((await db.getKv(key))?.n || 0) + 1;
      await db.setKv(key, { n, at: new Date().toISOString(), msg: msg.slice(0, 300) });
      if (n < SYNC_FAILS_BEFORE_NOTICE) return;
    } else if (isTransientGoogleError(msg)) return;
    await db.notify([l.user_id], "sync_error", `Google 同步出错（${l.gmail}）：${msg.slice(0, 300)}`, eventId == null ? `sync:${l.user_id}` : `sync:${l.user_id}:ev:${eventId}`);
  } catch (e) { console.error(e); }
}
/** 同步成功：失败次数归零，之前的错误通知删掉 */
async function clearSyncError(userId: number, eventId: number | null = null) {
  try {
    if (eventId == null) {
      if (await db.getKv(`syncfail:${userId}`)) await db.setKv(`syncfail:${userId}`, { n: 0 });
      await db.deleteNotifications(userId, "sync_error", `sync:${userId}`);
    } else await db.deleteNotifications(userId, "sync_error", `sync:${userId}:ev:${eventId}`);
  } catch (e) { console.error(e); }
}

/** 排程用：读取所有人的 Google 变更，并重试失败的同步 */
export async function pullAll(siteUrl: string) {
  const deadline = Date.now() + 22_000;
  for (const l of await db.listGoogleLinks()) {
    if (Date.now() > deadline) break;
    await ensureWatch(l.user_id, siteUrl).catch((e) => console.error(e));
    await pullFromGoogle(l.user_id, siteUrl, { minSeconds: 120, deadline });
  }
  await retryFailedSyncs(siteUrl, null, deadline + 5_000).catch((e) => console.error(e));
  await retryPendingDeletes(null, deadline + 10_000).catch((e) => console.error(e)); // 之前从 Google 删不掉的再试
}

// ---------- 快速同步：Google 推送通知 ----------
// Google 日历有变更时，Google 会马上通知 /api/google/push，App 再去读变更（几秒内同步）。
// 通知频道最长约 30 天，排程会在到期前自动续约。
const WATCH_TTL = 30 * 86400; // 秒
export async function ensureWatch(userId: number, siteUrl: string) {
  const l: any = await db.getGoogleLink(userId);
  if (!l?.calendar_id) return;
  const address = `${apiBase()}/api/google/push`;
  if (!address.startsWith("https://") && !env("GOOGLE_API_BASE")) return; // Google 只通知 https 网址
  if (l.watch_id) await stopWatch({ ...l, onlyLegacy: true }); // 旧版：整个连接只有一个通知
  for (const c of await db.listGoogleCals(userId)) {
    if (!c.enabled) continue;
    if (c.watch_id && c.watch_expires && new Date(c.watch_expires).getTime() > Date.now() + 2 * 86400_000) continue; // 还有效
    await stopCalWatch(l, c);
    const id = crypto.randomUUID();
    const token = `${userId}.${await sign(`watch:${userId}:${id}`)}`;
    const res = await gfetch(l, `/calendars/${encodeURIComponent(c.calendar_id)}/events/watch`, {
      method: "POST", body: JSON.stringify({ id, type: "web_hook", address, token, params: { ttl: String(WATCH_TTL) } }),
    });
    if (!res.ok) { console.error(`[Google 日历] 无法开启推送通知（${c.name}）：`, await gerror(res)); continue; }
    const d: any = await res.json();
    await db.setCalWatch(userId, c.calendar_id, { id, resource: d.resourceId || null, expires: new Date(Number(d.expiration) || Date.now() + WATCH_TTL * 1000) });
  }
}
async function stopCalWatch(l: any, c: any) {
  if (!c?.watch_id || !c?.watch_resource) return;
  await gfetch(l, "/channels/stop", { method: "POST", body: JSON.stringify({ id: c.watch_id, resourceId: c.watch_resource }) }).catch(() => {});
  await db.setCalWatch(l.user_id, c.calendar_id, { id: null, resource: null, expires: null });
}
async function stopWatch(l: any) {
  if (l?.watch_id && l?.watch_resource) {
    await gfetch(l, "/channels/stop", { method: "POST", body: JSON.stringify({ id: l.watch_id, resourceId: l.watch_resource }) }).catch(() => {});
    await db.setWatch(l.user_id, { id: null, resource: null, expires: null });
  }
  if (l?.onlyLegacy) return;
  for (const c of await db.listGoogleCals(l.user_id)) await stopCalWatch(l, c);
}
export async function pushTarget(req: Request) {
  const channel = req.headers.get("x-goog-channel-id") || "";
  const [uid, sig] = (req.headers.get("x-goog-channel-token") || "").split(".");
  const userId = Number(uid);
  if (!userId || !channel || !(await verify(`watch:${userId}:${channel}`, sig || ""))) return null;
  const l: any = await db.getGoogleLink(userId);
  if (!l || (l.watch_id !== channel && !(await db.hasCalWatch(userId, channel)))) return null; // 旧频道
  if (req.headers.get("x-goog-resource-state") === "sync") return null; // 开通时的测试通知
  return userId;
}
