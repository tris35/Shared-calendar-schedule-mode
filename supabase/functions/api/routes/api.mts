// 共享日历 API（Supabase Edge Function）：/api/*
// 除了注册、登录和 Google 授权回调，其他都要先登录（个人帐号）。
import { ALERT_EMAIL, alertOnce, sendMail } from "../lib/mail.mts";
import * as push from "../lib/push.mts";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import { apiBase, later } from "../lib/env.mts";
import { putPhoto, getPhotoData, deletePhotoData } from "../lib/photos.mts";
import * as db from "../lib/db.mts";
import * as dash from "../lib/dashboard.mts";
import * as rep from "../lib/repeat.mts";
import { getSettings, saveSettings, sign, photoSignature, avatarSignature } from "../lib/settings.mts";
import { buildBackup } from "../lib/backup.mts";
import { chat, claudeEnabled } from "../lib/claude.mts";
import { syncEvent, syncQueue, syncAll, retryPendingDeletes, deleteGoogleEvents, authUrl, handleCallback, disconnect, clientCredentials, redirectUri, mainUrl, listGoogleCalendars, listSyncCalendars, setCalendarEnabled, switchSyncCalendar, retryFailedSyncs, pullFromGoogle, ensureWatch, pushTarget } from "../lib/gcal.mts";
import { AuthError, signup, login, logout, forgotPassword, resetPassword, currentUser, changePassword, publicUser } from "../lib/auth.mts";
import { tr, langFrom, normLang, LANG_CODES, desc } from "../lib/i18n.mts";
import { oldClientWrite, isDbDown } from "../lib/client.mts";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 附加文件：每个最多 10 MB
const LATE_SEC = 120; // 通知迟到超过 2 分钟 = 被手机扣住了
const testPushAt = new Map<number, number>(); // 每人上一次「发测试通知」的时间

class HttpError extends Error {
  status: number; code?: string;
  constructor(status: number, msg: string, code?: string) { super(msg); this.status = status; this.code = code; }
}
const notFound = (): never => { throw new HttpError(404, "找不到"); };

// 照片空间上限（照片和文件放在 Cloudflare R2，免费 10 GB）；用到 80%、95% 寄信给日历创建者和管理信箱，满了就不能再上传
const photoLimit = () => (Number(Deno.env.get("PHOTO_LIMIT_MB")) > 0 ? Number(Deno.env.get("PHOTO_LIMIT_MB")) : 10240) * 1024 * 1024;
const mb = (b: number) => Math.round(b / 1048576);
async function checkSpace(adding: number) {
  const { bytes } = await db.photoBytes();
  if (bytes + adding > photoLimit()) throw new Error("照片空间已满，请联络管理员");
}
async function warnSpace() {
  const { bytes } = await db.photoBytes(), pct = bytes / photoLimit();
  if (pct < 0.8) return;
  const level = pct >= 0.95 ? 95 : 80;
  const to = [ALERT_EMAIL, ...(await db.calendarOwnerEmails())];
  const msg = `Photo space ${Math.round(pct * 100)}% used (${mb(bytes)} MB / ${mb(photoLimit())} MB).\n照片空间已用 ${Math.round(pct * 100)}%。`;
  await alertOnce(`storage:${level}`, level === 95 ? 24 : 24 * 7, to, `[Shared Calendar] Photo space ${Math.round(pct * 100)}%`, msg);
}
async function savePhotos(files: File[], eventId: number | null, author: string | null) {
  const out: any[] = [];
  const good = files.filter((f) => f instanceof File && IMAGE_TYPES.has(f.type));
  if (good.some((f) => f.size > MAX_PHOTO_BYTES)) throw new Error("照片太大（上限 4MB）");
  if (good.length) await checkSpace(good.reduce((n, f) => n + f.size, 0));
  for (const f of good) {
    const key = crypto.randomUUID();
    const buf = await f.arrayBuffer();
    await putPhoto(key, buf, f.type);
    out.push({ ...(await db.addPhoto({ event_id: eventId, blob_key: key, mime: f.type, author, size: buf.byteLength })), _buf: buf });
  }
  if (good.length) later(warnSpace());
  return out;
}
const strip = (rows: any[]) => rows.map(({ _buf, blob_key, ...p }) => p);

/** 头像照片的公开链接（带签名；v 换了照片就换，浏览器可以长久缓存） */
const avatarUrl = async (u: any, idKey = "id") => (u?.avatar_v ? `${apiBase()}/api/av/${u[idKey]}?v=${u.avatar_v}&s=${await avatarSignature(u[idKey])}` : null);
const withAvatar = async (rows: any[], idKey = "id") => Promise.all(rows.map(async ({ avatar_v, ...x }: any) => ({ ...x, avatar: await avatarUrl({ ...x, avatar_v }, idKey) })));

export async function handleApi(req: Request): Promise<Response> {
  const url = new URL(req.url);
  // 一律用主网址（照片链接、Google 日历里的链接都不会指向会过期/私人的测试网址）
  const siteUrl = mainUrl(url.origin);
  const method = req.method.toUpperCase();
  const seg = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const id = Number(seg[1]);
  const body = async () => (await req.json().catch(() => ({}))) as any;
  let lang = langFrom(req);
  // 资料改动后，在背景同步每个人的 Google 日历（不拖慢回应）
  const sync = (eventId: number | null | undefined) => { if (eventId) later(syncEvent(eventId, siteUrl)); };

  // 旧网页不能写资料：一定要在最前面（还没有任何写入、照片、Google、通知）
  if (oldClientWrite(method, seg, req.headers.get("x-client"))) return Response.json({ error: tr("请关掉 App 再打开", lang), code: "old_client" }, { status: 503 });

  try {
    // ---------- 不用登录的 ----------
    if (seg[0] === "auth" && method === "POST") {
      const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
      if (seg[1] === "signup") return Response.json(await signup(await body()));
      if (seg[1] === "login") return Response.json(await login(await body(), ip));
      if (seg[1] === "forgot") return Response.json(await forgotPassword(await body(), lang, ip));
      if (seg[1] === "reset") return Response.json(await resetPassword(await body(), ip));
      // 只有旧网页还会呼叫（关掉注册画面时）。一定要有 uid 而且是同一个人才删；旧网页没有送 uid → 永远不删
      if (seg[1] === "cancel") {
        const b = await body(), tok = String(b.token || ""), uid = Number(b.uid);
        const u: any = await currentUser(new Request(req.url, { headers: { authorization: `Bearer ${tok}` } }), url).catch(() => null);
        return Response.json({ ok: !!u && u.id === uid && !u.onboarded && (await db.cancelSignup(u.id)) });
      }
    }
    // Google 推送通知：Google 日历有变更 → 马上读回 App
    if (seg[0] === "google" && seg[1] === "push" && method === "POST") {
      const userId = await pushTarget(req);
      if (userId) later(pullFromGoogle(userId, siteUrl, { minSeconds: 0 }));
      return new Response(null, { status: 204 });
    }
    // Google 授权完成后跳回这里（浏览器直接打开；用签名的 state 验证是谁）
    if (seg[0] === "google" && seg[1] === "callback") {
      try {
        const link = await handleCallback(url);
        later((async () => {
          await ensureWatch(link.user_id, siteUrl).catch((e) => console.error(e));
          const l2: any = await db.getGoogleLink(link.user_id);
          for (const e of await db.listEvents({ from: new Date(Date.now() - 60 * 86400000).toISOString(), calendarId: l2?.app_calendar_id ?? -1 })) await syncEvent(e.id, siteUrl, link.user_id);
        })());
        return Response.redirect(`${mainUrl(siteUrl)}/?google=ok&email=${encodeURIComponent(link.gmail)}&cal=${(await db.getGoogleLink(link.user_id))?.app_calendar_id ?? ""}#settings`, 302);
      } catch (err: any) {
        // 用连接者自己的语言显示错误
        const uid = Number((url.searchParams.get("state") || "").split(".")[1]);
        const u = uid ? await db.getUser(uid).catch(() => null) : null;
        const msg = tr(String(err?.message || err), normLang(u?.lang));
        return Response.redirect(`${mainUrl(siteUrl)}/?google_error=${encodeURIComponent(msg)}#settings`, 302);
      }
    }

    // 手机收到通知后回报（手机的背景程式送来，没有登录资料；用订阅网址认是哪台手机）
    // 用伺服器自己的时间算迟到几秒（ts 是伺服器发通知时放进去的），手机时间不准也没关系
    if (seg[0] === "push" && seg[1] === "ack" && method === "POST") {
      const b = await body();
      const endpoint = String(b.endpoint || ""), ts = Number(b.ts);
      if (!push.okEndpoint(endpoint) || !Number.isFinite(ts) || ts > Date.now() + 60_000 || ts < Date.now() - 7 * 86400_000) throw new Error("无效的回报");
      const delay = Math.max(0, Math.round((Date.now() - ts) / 1000));
      const found = await db.ackPushSub(endpoint, delay);
      return Response.json({ ok: found, delay, late: delay > LATE_SEC });
    }

    // ---------- 以下都要登录 ----------
    const me = await currentUser(req, url);
    // 画面上的人和登录的人不同（另一个分页换了帐号）→ 什么都不做
    const opUser = req.headers.get("x-op-user");
    if (opUser !== null && Number(opUser) !== me.id) throw new HttpError(409, "这个画面是另一个帐号的，请重新载入", "op_user");
    if (opUser === null && req.headers.get("x-client") === "2" && !["GET", "HEAD", "OPTIONS"].includes(method)) throw new HttpError(400, "缺少帐号资料，请重新载入");
    await getSettings(); // 载入在 App 里加的管理员
    const who = me.name;
    const r = seg[0];
    if (!req.headers.get("x-lang")) lang = normLang(me.lang);
    // ---------- 现在用的日历（每个帐号自己的 + 被邀请的） ----------
    const myCals: any[] = await db.listMyCalendars(me.id);
    const wantCal = Number(req.headers.get("x-cal") || url.searchParams.get("cal") || 0);
    // 还没有日历（第一次登录的步骤还没做完）→ 只能用个人资料、建立 / 加入日历、通知
    if (!myCals.length && !["auth", "calendars", "join", "notifications", "admin-request", "settings"].includes(r)) throw new HttpError(409, "请先建立或加入日历");
    // 严格模式（新网页的写入）：一定要指定日历，而且现在还在里面；不改用别的日历，也不改「上次用的日历」
    const strict = req.headers.get("x-cal-strict") === "1";
    if (strict) {
      const want = req.headers.get("x-cal") || "";
      if (!/^[1-9]\d*$/.test(want)) throw new HttpError(400, "没有指定日历");
      const c = myCals.find((x) => x.id === Number(want));
      if (!c) throw new HttpError(403, "你已经不在这个日历");
      if (["events", "photos", "comments", "files"].includes(r) && !["GET", "HEAD"].includes(method) && c.role === "viewer") throw new HttpError(403, "你只能查看这个日历");
    }
    // 新网页指定了日历，但已经不在里面 → 不要偷偷改读另一个日历（画面会以为是原本那个）；帐号、日历清单、通知不分日历
    if (!strict && req.headers.get("x-client") === "2" && wantCal && !myCals.some((c) => c.id === wantCal) && !["auth", "calendars", "join", "notifications", "push", "feedback"].includes(r)) throw new HttpError(403, "你已经不在这个日历");
    // 没指定（新手机、重新登录）→ 打开上次用的日历
    const cur: any = myCals.find((c) => c.id === wantCal) || myCals.find((c) => c.id === me.last_calendar_id) || myCals[0] || { id: 0, role: "viewer" };
    const calId: number = cur.id;
    if (!strict && wantCal && calId === wantCal && me.last_calendar_id !== calId) { me.last_calendar_id = calId; await db.setLastCalendar(me.id, calId); }
    const templates = dash.calTemplates(cur), labelList = dash.calLabels(cur); // 这个日历的模板和标签
    // 每个日历自己管理：创建者 = 老板（什么都可以）；管理员由创建者在这个日历里选
    const adminIn = (cid: number | null) => { const c = myCals.find((x) => x.id === cid); return !!c && (c.role === "owner" || !!c.is_admin); };
    const calAdmin = () => adminIn(calId);
    const mustCalAdmin = () => { if (!calAdmin()) throw new HttpError(403, "只有管理员或日历创建者可以设定"); };
    const mustAdmin = mustCalAdmin;
    const mustOwner = () => { if (cur.role !== "owner") throw new HttpError(403, "只有日历创建者可以设定"); };
    const act = (action: string, title: string | null = null, eventId: number | null = null, cid: number | null = calId || null, eventIds: number[] | null = null) => db.logActivity(cid, me.id, action, title, eventId, eventIds);
    const tzOf = async () => cur.timezone || (await getSettings()).timezone || "Asia/Kuala_Lumpur";
    // 生日：在每个日历用名字是「生日」的标签
    const birthdayLabel = (cals: any[]) => (cid: number) => {
      const c = cals.find((x: any) => x.id === cid);
      const l = dash.calLabels(c).find((x: any) => /生日|birthday/i.test(x.name));
      return l ? { id: l.id, color: l.color } : null;
    };
    const refreshBirthdays = async (userId: number) => {
      later(deleteGoogleEvents((await db.deleteFutureBirthdays(userId)) as any));
      for (const eid of await db.ensureBirthdays(await tzOf(), birthdayLabel(await db.listMyCalendars(userId)), userId)) sync(eid);
    };
    const roleIn = (cid: number | null) => myCals.find((c) => c.id === cid)?.role as string | undefined;
    const mustEdit = () => { if (cur.role === "viewer") throw new HttpError(403, "你只能查看这个日历"); };
    // 行程一定要在我有加入的日历里；要修改的话不能是「只能查看」
    const needEvent = async (eid: number, write: boolean) => {
      const e: any = await db.getEvent(eid);
      if (!e || e.deleted_at || !roleIn(e.calendar_id)) notFound();
      if (strict && e.calendar_id !== calId) throw new HttpError(403, "这个活动不在这个日历里");
      if (write && roleIn(e.calendar_id) === "viewer") throw new HttpError(403, "你只能查看这个日历");
      return e;
    };
    const eventInput = () => body();
    // 负责人（Person in charge）：选片 / 了解 一定要选；只能选这个日历里的人（包括管理员）
    const resolvePerson = async (b: any, old: any, ticks: any, creating = false) => {
      const tid = ticks ? ticks.template_id : old?.template_id;
      const kind = templates.find((t: any) => t.id === tid)?.kind;
      const has = "person_id" in b;
      const pid = has ? (b.person_id ? Number(b.person_id) : null) : old?.person_id ?? null;
      if (has && pid != null && !(await db.listCalendarPeople(calId)).some((u: any) => u.id === pid)) throw new Error("无效的负责人");
      if ((kind === "photo" || kind === "sales") && pid == null && (creating || has || ticks)) throw new Error("请选择负责人");
      return has ? { person_id: pid } : {};
    };
    const eventDetail = async (eid: number) => {
      // 同时查（不要一个等一个），打开行程更快
      const [e, g, feed] = await Promise.all([db.getEvent(eid), db.getEventGoogle(eid, me.id), db.eventFeed(eid)]);
      if (!e) notFound();
      // 照片用自己的永久连结（跟 Google 日历里的一样，只能看那一张），网址里不放登录钥匙
      for (const f of feed as any[]) if (f.type === "photo") f.url = `${apiBase()}/api/p/${f.id}?s=${await photoSignature(f.id)}`;
      return { ...e, google: g ? { synced_at: g.synced_at, error: g.error } : null, feed, repeat: await rep.ruleFor(e), files: await db.listFiles(eid) };
    };

    if (r === "auth") {
      if (seg[1] === "me" && method === "GET") {
        const gu = calId ? await db.linkUserFor(me.id, calId) : null;
        const link = gu ? await db.getGoogleLink(gu) : null; // 我在这个日历的 Google 连接
        // 这个日历和哪个 Gmail 同步、谁连的（每个人都看得到）
        const cs: any = calId ? await db.calendarSyncLink(calId) : null;
        return Response.json({ ...publicUser(me), avatar: await avatarUrl(me), calendarSync: cs ? { gmail: cs.gmail, by: cs.name, mine: cs.owner_id === me.id } : null, google: link ? { gmail: link.gmail, appCalendarId: link.app_calendar_id ?? null, calendarName: link.calendar_name || desc(normLang(me.lang), "calendar") } : null });
      }
      // 头像照片：上传（App 已经裁成正方形、缩小）/ 移除
      // 注册到一半按「返回登录」→ 这个帐号不算注册（只限还没完成设定的帐号）
      if (seg[1] === "me" && !seg[2] && method === "DELETE") {
        if (me.onboarded) throw new Error("帐号已经完成设定，不能这样删除");
        if (await db.cancelSignup(me.id)) return Response.json({ ok: true });
        // 没有删 → 说清楚原因；只有真的已经在某个日历里才回 has_calendar
        const now: any = await db.getUser(me.id);
        const reason = !now ? "gone" : now.onboarded ? "onboarded" : (await db.listMyCalendars(me.id)).length ? "has_calendar" : "unknown";
        return Response.json({ ok: false, reason });
      }
      if (seg[1] === "me" && seg[2] === "avatar" && method === "PUT") {
        const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String((await body()).data || ""));
        if (!m) throw new Error("照片格式不支持");
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        if (bytes.length > 300 * 1024) throw new Error("照片太大");
        const u2: any = await db.setAvatar(me.id, bytes, m[1]);
        return Response.json({ ...publicUser({ ...u2, lang: me.lang }), avatar: await avatarUrl(u2) });
      }
      if (seg[1] === "me" && seg[2] === "avatar" && method === "DELETE") {
        const u2: any = await db.clearAvatar(me.id);
        return Response.json({ ...publicUser({ ...u2, lang: me.lang }), avatar: null });
      }
      if (seg[1] === "me" && method === "PATCH") {
        const b = await body();
        const out: any = { ...publicUser(me), avatar: await avatarUrl(me) };
        // 个人资料：名字、emoji、颜色、生日（只有月和日，可以不填）、时区
        const prof: any = {};
        if (b.name !== undefined) {
          const name = String(b.name || "").trim().slice(0, 40);
          if (!name) throw new Error("请输入名字");
          if (name === db.UNKNOWN_USER) throw new Error("请换一个名字");
          prof.name = name;
        }
        if (b.emoji !== undefined) prof.emoji = String(b.emoji || "").trim().slice(0, 16) || null;
        if (b.color !== undefined) {
          if (b.color && !/^#[0-9a-f]{6}$/i.test(String(b.color))) throw new Error("无效的颜色");
          prof.color = b.color ? String(b.color).toLowerCase() : null;
        }
        if (b.birth_month !== undefined || b.birth_day !== undefined) {
          const m = b.birth_month ? Math.floor(Number(b.birth_month)) : null, d = b.birth_day ? Math.floor(Number(b.birth_day)) : null;
          if ((m == null) !== (d == null)) throw new Error("请选择生日的月和日");
          if (m != null && (!(m >= 1 && m <= 12) || !(d! >= 1 && d! <= new Date(Date.UTC(2024, m, 0)).getUTCDate()))) throw new Error("生日日期不正确");
          prof.birth_month = m; prof.birth_day = d;
        }
        if (b.timezone !== undefined) {
          const tz = String(b.timezone || "");
          if (tz) { try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new Error("无效的时区"); } }
          prof.timezone = tz || null;
        }
        if (b.onboarded !== undefined) prof.onboarded = !!b.onboarded;
        if (["photo", "sales", "rates"].includes(b.tour_seen)) Object.assign(out, { tours_seen: ((await db.addTourSeen(me.id, b.tour_seen)) as any).tours_seen });
        if (Object.keys(prof).length) {
          const u2: any = await db.setProfile(me.id, prof);
          Object.assign(out, publicUser({ ...u2, lang: me.lang }));
          if (prof.name) for (const c of myCals) await db.ensureMember(prof.name, c.id);
          // 名字或生日改了 → 以后的生日行程重建（同步到 Google）
          const bdChanged = "birth_month" in prof && (prof.birth_month !== me.birth_month || prof.birth_day !== me.birth_day);
          if (bdChanged || (prof.name && prof.name !== me.name && me.birth_month)) await refreshBirthdays(me.id);
        }
        if (b.lang !== undefined && LANG_CODES.includes(b.lang)) {
          await db.setUserLang(me.id, b.lang);
          out.lang = b.lang;
          // 换语言 → 我的 Google 日历说明也换语言
          const gl: any = await db.getGoogleLink(me.id);
          if (gl) later((async () => {
            for (const e of await db.listEvents({ from: new Date(Date.now() - 60 * 86400000).toISOString(), calendarId: gl.app_calendar_id ?? -1 })) await syncEvent(e.id, siteUrl, me.id);
          })());
        }
        return Response.json(out);
      }
      if (seg[1] === "logout" && method === "POST") return Response.json(await logout(req));
      if (seg[1] === "password" && method === "POST") return Response.json(await changePassword(me, await body()));
    }

    if (r === "config" && method === "GET") {
      const s = await getSettings();
      return Response.json({ admin: calAdmin(), calAdmin: calAdmin(), calendarName: cur.name || "", claude: claudeEnabled(), timezone: cur.timezone || s.timezone, labels: db.LABELS, labelNames: cur.label_names || {}, labelList, templates, calendarId: calId, calendarRole: cur.role, googleLoginReady: !!clientCredentials(), siteUrl: mainUrl(siteUrl), googleRedirectUri: redirectUri() });
    }

    // ---------- 行程 ----------
    if (r === "events") {
      if (!seg[1]) {
        if (method === "GET") { const qs: any = Object.fromEntries(url.searchParams); return Response.json(await db.listEvents({ from: qs.from, to: qs.to, q: qs.q, calendarId: calId })); }
        if (method === "POST") {
          mustEdit();
          const b = await eventInput();
          const ticks = dash.resolveTicks(b, null, templates, true); // 模板可以不选；选了选片 / 了解要勾选
          const person = await resolvePerson(b, null, ticks, true);
          const extra = dash.resolveExtra(b, null, templates.find((x: any) => x.id === ticks?.template_id), true); // 模板自己加的栏位
          dash.applyLabel(b, labelList);
          const rule = rep.cleanRule(b.repeat); // 先检查重复设定，不对就不建立
          const e = await db.createEvent({ ...b, calendar_id: calId }, who);
          await db.setEventExtra(e.id, { ...ticks, ...person, extra, ...("label_id" in b ? { label_id: b.label_id } : {}), created_by_id: me.id });
          // 重复：这个是第一次，以后的一起建立（到 3 年后的年底），排队同步到 Google
          if (rule) {
            try { later(syncQueue(await rep.startSeries(e.id, rule, await tzOf(), me.id), siteUrl)); }
            catch (er) { await db.deleteEvent(e.id, me.id); throw er; }
          }
          await act("event_created", e.title, e.id);
          sync(e.id);
          return Response.json(await db.getEvent(e.id));
        }
      }
      // 一次帮很多活动选模板 / Legends 或 WM / 类型 / 负责人（Reports 里没勾选的列表）。回传原本的值，复原时送回来（restore）
      if (seg[1] === "bulk-ticks" && method === "POST") {
        mustEdit();
        const b = await body();
        const items = Array.isArray(b.items) ? b.items.slice(0, 1000) : [];
        if (!items.length) throw new Error("请选择活动");
        const restore = !!b.restore;
        const pplIds = restore ? new Set((await db.listCalendarPeople(calId)).map((u: any) => u.id)) : null;
        const before: any[] = [], ids: number[] = [];
        for (const it of items) {
          const eid = Number(it?.id);
          if (!Number.isInteger(eid)) throw new Error("无效的活动");
          if ((await needEvent(eid, true)).calendar_id !== calId) throw new Error("只能改这个日历里的活动");
        }
        for (const it of items) {
          const eid = Number(it.id);
          const old: any = await db.getEvent(eid);
          if (!old) continue;
          before.push({ id: eid, template_id: old.template_id ?? null, brand: old.brand ?? null, soft: old.soft ?? null, sales_type: old.sales_type ?? null, person_id: old.person_id ?? null });
          if (restore) {
            // 复原：照原本的值写回去（原本可能就是不完整的，所以不检查）
            const tid = it.template_id && templates.some((t: any) => t.id === it.template_id) ? String(it.template_id) : null;
            await db.setEventExtra(eid, { template_id: tid, brand: dash.BRANDS.includes(it.brand) ? it.brand : null, soft: dash.SOFTS.includes(it.soft) ? it.soft : null, sales_type: dash.SALES_TYPES.includes(it.sales_type) ? it.sales_type : null, person_id: it.person_id && pplIds!.has(Number(it.person_id)) ? Number(it.person_id) : null });
          } else {
            const ticks = dash.resolveTicks(it, old, templates, true);
            const person = await resolvePerson(it, old, ticks);
            const owner = !old.created_by_id ? { created_by_id: me.id } : {};
            await db.setEventExtra(eid, { ...ticks, ...person, ...owner });
          }
          ids.push(eid);
        }
        // Google：不要一下子全部送出去（Google 会拒绝），排队一个一个同步
        await db.markSyncPending(ids);
        later(syncQueue(ids, siteUrl));
        if (!restore) {
          const tn = templates.find((t: any) => t.id === items[0].template_id)?.name || "";
          await act("event_template", `${before.length} 个活动 → ${tn}`, null, calId || null, ids);
        }
        return Response.json({ before });
      }
      if (seg[1]) await needEvent(id, method !== "GET"); // 只能看 / 改自己日历里的行程
      // 在时间线发文：文字 + 照片（可只有其中一个）
      if (seg[2] === "posts" && method === "POST") {
        if (!(await db.getEvent(id))) notFound();
        const form = await req.formData();
        const text = String(form.get("text") || "").trim();
        const files = form.getAll("photos") as File[];
        if (!text && !files.length) throw new Error("请输入文字或选择照片");
        if (text) await db.addComment({ event_id: id, author: who, body: text });
        await savePhotos(files, id, who);
        sync(id);
        return Response.json(await eventDetail(id));
      }
      if (seg[2] === "sync" && method === "POST") return Response.json(await syncEvent(id, siteUrl, me.id));
      // 表情回应（长按 / 双击）：同一个表情再按一次就拿掉；不同步到 Google
      if (seg[2] === "reactions" && method === "POST") {
        const b = await body();
        await db.toggleReaction(id, String(b.type || ""), Number(b.target), me.id, who, String(b.emoji || ""));
        return Response.json(await eventDetail(id));
      }
      // 附加文件：PDF、Word、Excel…（每个最多 10 MB，算在照片空间里）
      if (seg[2] === "files" && method === "POST") {
        if (!(await db.getEvent(id))) notFound();
        const files = ((await req.formData()).getAll("files") as File[]).filter((f) => f instanceof File && f.size > 0);
        if (!files.length) throw new Error("请选择文件");
        if (files.length > 10) throw new Error("一次最多 10 个文件");
        if (files.some((f) => f.size > MAX_FILE_BYTES)) throw new Error("文件太大（上限 10MB）");
        await checkSpace(files.reduce((n, f) => n + f.size, 0));
        for (const f of files) {
          const key = `files/${crypto.randomUUID()}`;
          await putPhoto(key, await f.arrayBuffer(), f.type || "application/octet-stream");
          await db.addFile({ event_id: id, blob_key: key, name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, author: who });
        }
        later(warnSpace());
        sync(id);
        return Response.json(await eventDetail(id));
      }
      if (!seg[2]) {
        if (method === "GET") return Response.json(await eventDetail(id));
        if (method === "PATCH") {
          const b = await eventInput();
          const old: any = await db.getEvent(id);
          if (!old) notFound();
          // 重复活动：只改这个 / 这个和以后的 / 全部；repeat = 新的重复设定（没送 = 不变，null = 不重复）
          const scope = old.series_id && ["following", "all"].includes(b.scope) ? b.scope : "one";
          const newRule = "repeat" in b ? rep.cleanRule(b.repeat) : undefined;
          const ticks = dash.resolveTicks(b, old, templates); // 只有送了模板 / 勾选才检查
          const person = await resolvePerson(b, old, ticks);
          // 自订栏位：送了栏位或换了模板才检查（只改标题时，不会因为模板后来加了必填栏位而存不了）
          const tid = ticks ? ticks.template_id : old.template_id;
          const exChk = "extra" in b || (ticks && ticks.template_id !== old.template_id);
          const extra = exChk ? { extra: dash.resolveExtra(b, old, templates.find((x: any) => x.id === tid), true) } : {};
          dash.applyLabel(b, labelList);
          const e = await db.updateEvent(id, b, who);
          if (!e) notFound();
          // 从 Google 同步进来的行程没有负责人：第一个在网站里选模板的人就是负责人
          const owner = !old.created_by_id && ticks?.template_id ? { created_by_id: me.id } : {};
          await db.setEventExtra(id, { ...(ticks || {}), ...person, ...extra, ...("label_id" in b ? { label_id: b.label_id } : {}), ...owner });
          // 选了 / 换了模板 → 最新动态
          if (ticks?.template_id && ticks.template_id !== old.template_id) await act("event_template", `${e.title} → ${templates.find((t: any) => t.id === ticks.template_id)?.name || ""}`, id);
          if (!old.series_id && newRule) later(syncQueue(await rep.startSeries(id, newRule, await tzOf(), me.id), siteUrl));
          else if (old.series_id && scope !== "one") {
            const res = await rep.applyToSeries({ old, now: await db.getEvent(id), scope, rule: newRule, tz: await tzOf(), who, userId: me.id });
            if (res.gone.length) later(deleteGoogleEvents(res.gone));
            if (res.sync.length) later(syncQueue(res.sync, siteUrl));
          }
          sync(id);
          return Response.json(await db.getEvent(id));
        }
        if (method === "DELETE") {
          const mappings = await db.listEventGoogle(id);
          const gone: any = await db.getEvent(id);
          const ok = await db.deleteEvent(id, me.id); // 放进回收站（5 天内可以复原；照片 5 天后才删）
          if (ok) {
            // 重复活动：只删这个（以后不会补回来）/ 这个和以后的 / 全部
            const sc = url.searchParams.get("scope");
            const more = gone?.series_id ? await rep.deleteFromSeries(gone, sc === "following" || sc === "all" ? sc : "one", me.id, await tzOf()) : { gone: [], ids: [] };
            await act("event_deleted", gone?.title || null, id, calId || null, more.ids.length ? [id, ...more.ids] : null);
            later(deleteGoogleEvents([...(mappings as any), ...more.gone]));
          }
          return Response.json({ ok });
        }
      }
    }

    // ---------- 照片 ----------
    if (r === "photos") {
      const p = await db.getPhoto(id);
      if (!p) notFound();
      // 照片要属于你能看到的日历；还没放进活动的照片（例如 AI 助手对话上传的）：只有上传的人和管理员能碰
      if (p.event_id) await needEvent(p.event_id, method !== "GET");
      else if (p.author !== who && !calAdmin()) notFound();
      if (seg[2] === "file" && method === "GET") {
        const data = await getPhotoData(p.blob_key);
        if (!data) notFound();
        return new Response(data, { headers: { "Content-Type": p.mime, "Cache-Control": "private, max-age=86400" } });
      }
      if (seg[2] === "comments") {
        if (method === "GET") return Response.json(await db.listComments({ photo_id: id }));
        if (method === "POST") { const c = await db.addComment({ photo_id: id, author: who, body: (await body()).body }); sync(p.event_id); return Response.json(c); }
      }
      if (!seg[2] && method === "DELETE") {
        const ok = await db.deletePhoto(id);
        later(deletePhotoData(p.blob_key));
        sync(p.event_id);
        return Response.json({ ok });
      }
    }

    // ---------- 意见回馈：文字 + 截图 → 存起来，寄信给管理信箱 ----------
    if (r === "feedback" && method === "POST" && !seg[1]) {
      const form = await req.formData();
      const text = String(form.get("text") || "").trim().slice(0, 4000);
      const shot = form.get("shot");
      const hasShot = shot instanceof File && shot.size > 0;
      if (!text && !hasShot) throw new Error("请写下问题或建议");
      if (hasShot && (!IMAGE_TYPES.has(shot.type) || shot.size > MAX_PHOTO_BYTES)) throw new Error("截图格式不对或太大（上限 4MB）");
      if ((await db.feedbackToday(me.id)) >= 20) throw new Error("今天已经送出很多次了，请明天再试");
      const page = String(form.get("page") || "").slice(0, 200), device = String(form.get("device") || req.headers.get("user-agent") || "").slice(0, 300);
      let shotKey: string | null = null, buf: Uint8Array | null = null;
      if (hasShot) {
        buf = new Uint8Array(await shot.arrayBuffer());
        shotKey = `feedback/${crypto.randomUUID()}.${shot.type === "image/png" ? "png" : "jpg"}`;
        await putPhoto(shotKey, buf.buffer as ArrayBuffer, shot.type);
      }
      const row = await db.addFeedback({ user_id: me.id, calendar_id: cur.id || null, body: text, page, device, shot_key: shotKey });
      const when = new Date(row.created_at).toLocaleString("en-GB", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" });
      later(sendMail([ALERT_EMAIL], `[Shared Calendar] Feedback #${row.id} · ${me.name}`,
        `${text || "(screenshot only)"}\n\n— ${me.name} <${me.email}>\n${when} (Malaysia time)\nPage: ${page || "-"}\nCalendar: ${cur.name || cur.id || "-"}\nDevice: ${device}`,
        undefined, buf ? [{ filename: `screenshot-${row.id}.${shotKey!.split(".").pop()}`, content: buf, contentType: (shot as File).type }] : undefined)
        .catch((e) => console.error("[feedback mail]", String(e?.message || e).slice(0, 200))));
      return Response.json({ ok: true, id: row.id });
    }

    // ---------- 手机通知：订阅 / 取消（每台手机一个） ----------
    if (r === "push") {
      if (seg[1] === "key" && method === "GET") return Response.json({ key: (await push.vapidKeys()).publicKey });
      if (seg[1] === "subscribe" && method === "POST") {
        const b = await body();
        const endpoint = String(b.endpoint || ""), p256dh = String(b.keys?.p256dh || ""), auth = String(b.keys?.auth || "");
        if (!push.okEndpoint(endpoint) || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,30}$/.test(auth)) throw new Error("无效的通知订阅");
        await db.savePushSub(me.id, endpoint, p256dh, auth);
        return Response.json({ ok: true });
      }
      // 发测试通知：1 分钟后到（先锁屏等），每人每 2 分钟最多一次
      if (seg[1] === "test" && method === "POST") {
        const last = testPushAt.get(me.id) || 0;
        if (Date.now() - last < 120_000) throw new HttpError(429, "刚发过测试通知，请等 2 分钟再试");
        if (!(await db.pushSubsForUser(me.id)).length) throw new Error("这台手机还没打开提醒通知");
        testPushAt.set(me.id, Date.now());
        later(push.sendMyTestPush(mainUrl(siteUrl), me.id, 60_000));
        return Response.json({ ok: true, in_sec: 60 });
      }
      if (seg[1] === "unsubscribe" && method === "POST") { await db.deletePushSub(me.id, String((await body()).endpoint || "")); return Response.json({ ok: true }); }
    }

    // ---------- 附加文件：下载 / 删除 ----------
    if (r === "files") {
      const f: any = await db.getFile(id);
      if (!f) notFound();
      await needEvent(f.event_id, method !== "GET");
      if (method === "GET") {
        const data = await getPhotoData(f.blob_key);
        if (!data) notFound();
        return new Response(data, { headers: { "Content-Type": f.mime, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "Cache-Control": "private, max-age=3600" } });
      }
      if (method === "DELETE") {
        const ok = await db.deleteFile(id);
        if (ok) later(deletePhotoData(f.blob_key));
        sync(f.event_id);
        return Response.json({ ok });
      }
    }

    if (r === "comments" && method === "DELETE") {
      const c: any = await db.getComment(id);
      if (!c) notFound();
      // 活动的留言、照片的留言：要在你能编辑的日历里才能删；不属于任何活动的：只有写的人和管理员
      const ph: any = !c.event_id && c.photo_id ? await db.getPhoto(c.photo_id) : null;
      const evId = c.event_id || ph?.event_id;
      if (evId) await needEvent(evId, true);
      else if (c.author !== who && !calAdmin()) notFound();
      const ok = await db.deleteComment(id);
      if (c) sync(c.event_id);
      return Response.json({ ok });
    }

    // ---------- Dashboard：所有登录的人都能看；Rate 只有管理员能改 ----------
    if (r === "dashboard") {
      mustCalAdmin(); // Reports（金额）只给创建者和管理员看
      if (!seg[1] && method === "GET") {
        const tz = await tzOf();
        const [rows, manual, rates, fixedAll] = await Promise.all([db.dashEvents(calId, dash.DASH_START, tz), db.dashManual(calId), db.dashRates(calId), db.getKv("dash_fixed")]);
        // 固定数据（例如 2026 年 10、11 月）：只能在资料库改，App 里没有人能改；那几个月不算行程
        const fixed = ((fixedAll as any) || {})[String(calId)] || {};
        const live = rows.filter((x: any) => !fixed[String(x.date).slice(0, 7)]);
        const people = (await db.listCalendarPeople(calId)).map((u: any) => ({ id: u.id, name: u.name }));
        return Response.json({ ...dash.buildEvents(live, manual, templates), fixed, rates: dash.rateHistory(rates), admin: calAdmin(), canEdit: cur.role !== "viewer", templates, people, dataStart: dash.DASH_START });
      }
      // 管理员：把活动排除在分析之外 / 加回来（日历和 Google 日历都不变）
      if (seg[1] === "exclude" && method === "PUT") {
        mustCalAdmin();
        const b = await body();
        const eid = Number(b.id);
        if ((await needEvent(eid, false)).calendar_id !== calId) notFound();
        await db.setDashExcluded(eid, !!b.excluded);
        return Response.json({ ok: true, id: eid, excluded: !!b.excluded });
      }
      if (seg[1] === "rates" && method === "PUT") {
        mustCalAdmin();
        await db.saveDashRate(calId, dash.cleanRate(await body()), who);
        return Response.json({ rates: dash.rateHistory(await db.dashRates(calId)) });
      }
      if (seg[1] === "rates" && method === "DELETE") {
        mustCalAdmin();
        const q = url.searchParams;
        if (!(await db.deleteDashRate(calId, String(q.get("brand")), String(q.get("cat")), String(q.get("from"))))) notFound();
        return Response.json({ rates: dash.rateHistory(await db.dashRates(calId)) });
      }
    }
    // ---------- 模板和标签（管理员在 Settings 新增 / 改名 / 删除） ----------
    // 模板：固定 3 个，管理员只能改名字
    if (r === "event-templates" && method === "PUT") {
      mustCalAdmin();
      const list = dash.renameTemplates(templates, (await body()).templates);
      await db.setCalendarTemplates(calId, list);
      for (const t of list) { const o = templates.find((x: any) => x.id === t.id); if (o && o.name !== t.name) await act("template_renamed", `${o.name} → ${t.name}`); }
      return Response.json({ templates: list });
    }
    // 标签：管理员可以改 / 删；新增行程时每个人都可以按「+」加一个
    if (r === "label-list" && method === "PUT") {
      mustCalAdmin();
      const list = dash.cleanLabels((await body()).labels);
      await db.setCalendarLabels(calId, list);
      return Response.json({ labelList: list });
    }
    if (r === "label-list" && method === "POST") {
      mustEdit();
      const b = await body();
      const list = dash.cleanLabels([...labelList, { name: b.name, color: b.color, template_id: b.template_id || null }]);
      if (list.length > 60) throw new Error("标签太多了");
      await db.setCalendarLabels(calId, list);
      await act("label_added", list[list.length - 1].name);
      return Response.json({ labelList: list, label: list[list.length - 1] });
    }


    // ---------- 日历：我的日历清单、改名、成员、邀请连结 ----------
    if (r === "calendars") {
      if (!seg[1] && method === "GET") return Response.json({ current: calId, calendars: myCals.map((c) => ({ id: c.id, name: c.name, color: c.color || null, role: c.role, members: c.member_count })) });
      if (!seg[1] && method === "POST") { // 另外建立一个新日历
        const nb = await body();
        const nid = await db.createCalendar(String(nb.name || ""), me.id, nb.color ? String(nb.color) : null);
        await db.ensureMember(me.name, nid);
        await db.logActivity(nid, me.id, "calendar_created", null, null);
        for (const eid of await db.ensureBirthdays(await tzOf(), birthdayLabel(await db.listMyCalendars(me.id)), me.id)) sync(eid);
        return Response.json({ id: nid });
      }
      const cid = Number(seg[1]);
      const role = roleIn(cid);
      if (!role) notFound();
      const ownerOnly = () => { if (role !== "owner") throw new HttpError(403, "只有日历拥有者可以这样做"); };
      if (!seg[2] && method === "PATCH") { ownerOnly(); await db.renameCalendar(cid, String((await body()).name || "")); return Response.json({ ok: true }); }
      // 把创建者（和 Google 同步）交给另一个成员；原本的人变成管理员
      if (seg[2] === "transfer" && method === "POST") {
        ownerOnly();
        const to = Number((await body()).userId);
        const target: any = (await db.listCalendarPeople(cid)).find((u: any) => u.id === to);
        if (!target || to === me.id) throw new Error("请选择这个日历里的另一个人");
        const moved = await db.transferCalendar(cid, me.id, to);
        await db.setCalendarAdmin(cid, me.id, true); // 交出去以后自己还是这个日历的管理员
        if (moved) later(ensureWatch(moved, siteUrl));
        await db.notify([to], "transfer", `${me.name} 把「${(myCals.find((c) => c.id === cid) || {}).name || ""}」的创建者${moved ? "和 Google 同步" : ""}交给了你`, `transfer:${cid}`);
        await db.logActivity(cid, me.id, "calendar_transferred", target.name, null);
        return Response.json({ ok: true, google: !!moved });
      }
      if (seg[2] === "people" && method === "GET") return Response.json(await db.listCalendarPeople(cid));
      if (seg[2] === "people" && seg[3] && method === "PATCH") {
        ownerOnly();
        const nr = (await body()).role === "viewer" ? "viewer" : "editor";
        return Response.json({ ok: await db.setCalendarRole(cid, Number(seg[3]), nr) });
      }
      if (seg[2] === "people" && seg[3] && method === "DELETE") {
        const uid = Number(seg[3]);
        if (uid !== me.id) { // 自己可以离开；移除别人：创建者，或管理员（管理员不能移除其他管理员）
          if (!adminIn(cid)) throw new HttpError(403, "只有管理员或日历创建者可以移除");
          const u: any = (await db.listCalendarPeople(cid)).find((x: any) => x.id === uid);
          if (u?.admin && role !== "owner") throw new HttpError(403, "只有日历创建者可以移除管理员");
        }
        return Response.json({ ok: await db.removeCalendarMember(cid, uid) });
      }
      // 邀请连结（可以编辑 / 只能查看）：只有管理员可以产生，3 天有效；管理员可以让旧连结全部失效
      // 邀请：可以编辑的人都可以（只能查看的不行）；只给一个 Gmail 用
      const canManage = adminIn(cid); // 创建者和这个日历的管理员
      if (seg[2] === "invite" && method === "POST") {
        if (role === "viewer") throw new HttpError(403, "你只能查看这个日历");
        const b = await body();
        const email = String(b.email || "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("请输入正确的 Email 地址");
        if ((await db.listCalendarPeople(cid)).some((u: any) => String(u.email).toLowerCase() === email)) throw new Error("这个人已经在日历里了");
        const ir = b.role === "viewer" ? "viewer" : "editor";
        const token = crypto.randomUUID().replace(/-/g, "");
        await db.createInvite(cid, ir, me.id, token, email);
        return Response.json({ token, role: ir, email, url: `${mainUrl(siteUrl)}/?join=${token}`, expires_at: new Date(Date.now() + 3 * 86400_000).toISOString() });
      }
      // 等待加入：创建者 / 管理员看全部，其他人看自己邀请的
      if (seg[2] === "invites" && !seg[3] && method === "GET") {
        if (role === "viewer") return Response.json([]);
        const list = (await db.listInvites(cid)).filter((x: any) => canManage || x.created_by === me.id);
        return Response.json(list.map((x: any) => ({ ...x, url: `${mainUrl(siteUrl)}/?join=${x.token}`, mine: x.created_by === me.id })));
      }
      if (seg[2] === "invites" && seg[3] && method === "DELETE") {
        const row: any = await db.getInviteRow(cid, seg[3]);
        if (!row || !(canManage || row.created_by === me.id)) notFound();
        return Response.json({ ok: await db.cancelInvite(cid, seg[3]) });
      }
      if (seg[2] === "invite" && method === "DELETE") { if (!adminIn(cid)) throw new HttpError(403, "只有管理员或日历创建者可以设定"); await db.revokeInvites(cid); return Response.json({ ok: true }); }
    }
    // 用邀请连结加入
    if (r === "join") {
      const token = String(seg[1] || (method === "POST" ? (await body()).token : "") || "");
      const inv: any = token ? await db.getInvite(token) : null;
      if (!inv) throw new HttpError(404, "邀请连结无效或已经失效");
      // 邀请只给一个 Gmail：别的帐号不能用
      if (inv.email && String(inv.email).toLowerCase() !== String(me.email).toLowerCase()) throw new HttpError(403, "这个邀请不是给你的");
      if (method === "GET") return Response.json({ calendar: inv.calendar_name, role: inv.role });
      if (method === "POST") {
        await db.markInviteUsed(token, me.id);
        const already = roleIn(inv.calendar_id);
        await db.joinCalendar(inv.calendar_id, me.id, inv.role);
        await db.ensureMember(me.name, inv.calendar_id);
        if (!already) {
          await db.logActivity(inv.calendar_id, me.id, "joined", null, null);
          for (const eid of await db.ensureBirthdays(await tzOf(), birthdayLabel(await db.listMyCalendars(me.id)), me.id)) sync(eid);
        }
        return Response.json({ id: inv.calendar_id, name: inv.calendar_name, role: inv.role });
      }
    }

    // ---------- 回收站：删除的活动留 5 天，可以复原 ----------
    if (r === "trash") {
      if (!seg[1] && method === "GET") return Response.json({ days: db.TRASH_DAYS, items: await db.listTrash(calId) });
      if (seg[1] && !seg[2] && method === "GET") {
        const e: any = await db.getEvent(id);
        if (!e || e.calendar_id !== calId || !e.deleted_at) notFound();
        const log = (await db.eventFeed(id)).filter((f: any) => f.type === "log").map((f: any) => ({ author: f.author, body: f.body, created_at: f.created_at }));
        const by: any = e.deleted_by ? await db.getUser(e.deleted_by) : null;
        return Response.json({
          id, title: e.title, start: e.start, end: e.end, all_day: !!e.all_day, label: e.label, deleted_at: e.deleted_at,
          deleted_by: by ? { name: by.name, emoji: by.emoji, color: by.color, avatar: await avatarUrl(by) } : null,
          log, canRestore: !!by && by.id === me.id && cur.role !== "viewer",
        });
      }
      if (seg[1] && seg[2] === "restore" && method === "POST") {
        mustEdit();
        const e: any = await db.getEvent(id);
        if (!e || e.calendar_id !== calId || !e.deleted_at) notFound();
        await db.restoreEvent(id);
        await act("event_restored", e.title, id);
        sync(id); // Google 上也救回来
        return Response.json({ ok: true, items: await db.listTrash(calId) });
      }
    }
    // 备份：管理员随时下载（events.csv / backup.json）；Top Admin 可以马上寄一次
    if (r === "admin" && seg[1] === "backup") {
      mustAdmin();
      if (seg[2] === "info" && method === "GET") return Response.json({ lastBackup: (await getSettings()).lastBackup || null, saved: (await db.listBackups(calId)).map((x: any) => ({ id: x.id, stamp: x.stamp, at: x.created_at, events: x.counts?.events ?? null })), photoBackup: await db.photoBackupStats() });
      // 每周存下来的备份：下载其中一份
      if (seg[2] === "saved" && seg[3] && method === "GET") {
        const b: any = await db.getBackup(Number(seg[3]), calId);
        if (!b) notFound();
        const csv = url.searchParams.get("format") === "csv";
        return new Response(csv ? b.csv : b.json, { headers: {
          "Content-Type": csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="the-legend-${csv ? "events" : "backup"}-${b.stamp}.${csv ? "csv" : "json"}"` } });
      }
      if (!seg[2] && method === "GET") {
        const b = await buildBackup(calId);
        const csv = url.searchParams.get("format") === "csv";
        return new Response(csv ? b.csv : b.json, { headers: {
          "Content-Type": csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="the-legend-${csv ? "events" : "backup"}-${b.stamp}.${csv ? "csv" : "json"}"` } });
      }
    }
    // 照片空间（管理员看）
    if (r === "admin" && seg[1] === "storage" && method === "GET") {
      mustAdmin();
      const u = await db.photoBytes(calId), all = await db.photoBytes();
      return Response.json({ bytes: u.bytes, count: u.count, limit: photoLimit(), allBytes: all.bytes });
    }

    // ---------- 第 2 版：Label & People、申请管理员、通知、最新动态 ----------
    // People：日历里的人（emoji、颜色、名字、生日）；管理员可以移除（离职 → 名字变成「未知用户」，资料保留）
    if (r === "people") {
      if (!seg[1] && method === "GET") return Response.json(await withAvatar(await db.listCalendarPeople(calId)));
      if (seg[1] && method === "DELETE") {
        mustCalAdmin();
        const uid = Number(seg[1]);
        if (uid === me.id) throw new Error("不能移除自己");
        const u: any = (await db.listCalendarPeople(calId)).find((x: any) => x.id === uid);
        if (!u) notFound();
        if (u.role === "owner") throw new Error("不能移除日历创建者");
        if (u.admin && cur.role !== "owner") throw new HttpError(403, "只有日历创建者可以移除管理员");
        // 只移出这个日历：帐号还在，其他日历不受影响；他写过的活动、留言都留着
        await db.removeCalendarMember(calId, uid);
        await act("person_removed", u.name);
        return Response.json({ ok: true });
      }
    }
    // 员工申请成为管理员（要先注册、登录）→ 通知所有管理员
    if (r === "admin-request") {
      if (method === "GET") return Response.json({ admin: calAdmin(), request: calId ? await db.myAdminRequest(me.id, calId) : null });
      if (method === "POST") {
        if (calAdmin()) return Response.json({ admin: true });
        if (!calId) throw new Error("请先建立或加入日历");
        const rid = await db.createAdminRequest(me.id, calId);
        if (rid) await db.notify([cur.owner_id].filter(Boolean), "admin_request", `${me.name}（${me.email}）申请成为「${cur.name || ""}」的管理员`, `admin_request:${rid}`);
        return Response.json({ admin: false, request: await db.myAdminRequest(me.id, calId) });
      }
    }
    // 通知（弹出 + 声音）
    if (r === "notifications") {
      if (method === "GET") { const items = await db.listNotifications(me.id); return Response.json({ items, unread: items.filter((x: any) => !x.read_at).length }); }
      if (seg[1] === "read" && method === "POST") { await db.readNotifications(me.id, Number((await body()).upTo) || 0); return Response.json({ ok: true }); }
    }
    // 最新动态（所有人）
    if (r === "activity" && seg[1] === "unread" && method === "GET") return Response.json({ unread: await db.activityUnread(me.id, [calId]) });
    if (r === "activity" && seg[1] === "seen" && method === "POST") { await db.setActivitySeen(me.id, Math.floor(Number((await body()).upTo) || 0)); return Response.json({ ok: true }); }
    if (r === "activity" && seg[1] && seg[2] === "events" && method === "GET") return Response.json(await db.activityEvents(Number(seg[1]), [calId]));
    if (r === "activity" && !seg[1] && method === "GET") {
      const before = Number(url.searchParams.get("before")) || null;
      return Response.json(await withAvatar(await db.listActivity([calId], before), "user_id"));
    }

    // ---------- 成员 ----------
    if (r === "members") {
      if (!seg[1]) {
        if (method === "GET") return Response.json(await db.listMembers(calId));
        if (method === "POST") { mustEdit(); return Response.json(await db.createMember(await body(), calId)); }
      }
      const mem: any = await db.getMember(id);
      if (!mem || mem.calendar_id !== calId) notFound();
      mustEdit();
      if (method === "PATCH") { const m = await db.updateMember(id, await body()); if (!m) notFound(); return Response.json(m); }
      if (method === "DELETE") return Response.json({ ok: await db.deleteMember(id) });
    }

    // ---------- 我的 Google 日历 ----------
    if (r === "google") {
      // 这个日历的 Google 连接（每个日历可以连不同的 Gmail）
      const gu = await db.linkUserFor(me.id, calId);
      if (seg[1] === "connect" && method === "POST") {
        // 这个日历已经有人同步 / 这个 Gmail 已经有人连了 → 不用（也不能）再连接
        const gmail = String((await body()).gmail || me.email).trim().toLowerCase();
        const cs: any = await db.calendarSyncLink(calId);
        if (cs && cs.owner_id !== me.id) throw new HttpError(409, `这个日历已经由 ${cs.name} 同步 ${cs.gmail}，你不用再连接`);
        if (cur.role !== "owner") throw new HttpError(403, "只有日历的创建者可以连接 Google 日历");
        const uid = await db.linkUserForNew(me.id, calId);
        const taken: any = await db.gmailLinkedBy(gmail, uid);
        if (taken) throw new HttpError(409, `${gmail} 已经由 ${taken.name} 连接到另一个日历`);
        return Response.json({ url: await authUrl(siteUrl, uid, gmail, calId) });
      }
      if (seg[1] === "disconnect" && method === "POST") { if (gu) await disconnect(gu); return Response.json({ ok: true }); }
      if (!gu) { if (seg[1] === "calendars" && method === "GET") return Response.json([]); if (seg[1] === "pull") return Response.json({ skipped: true }); throw new Error("这个日历还没连接 Google 日历"); }
      // 我的 Google「我的日历」清单，和每个日历是否同步（勾选）
      if (seg[1] === "calendars" && !seg[2] && method === "GET") return Response.json(await listSyncCalendars(gu));
      if (seg[1] === "calendars" && seg[2] && method === "PUT") {
        const r = await setCalendarEnabled(gu, decodeURIComponent(seg[2]), !!(await body()).enabled);
        later(ensureWatch(gu, siteUrl));
        if (r.unlinked.length) later(syncQueue(r.unlinked, siteUrl)); // 失去对应的活动 → 写进主日历（没做完的由 sync-all 接着做）
        return Response.json({ ok: true, unlinked: r.unlinked.length });
      }
      // 改成和另一个 Google 日历双向同步（例如「拍摄」）
      if (seg[1] === "sync-calendar" && method === "POST") {
        const r = await switchSyncCalendar(gu, String((await body()).calendarId || ""));
        later(ensureWatch(gu, siteUrl));
        return Response.json(r);
      }
      // 从我的 Google「共享日历」读回变更（打开 App 时会呼叫；1 分钟内只读一次）
      if (seg[1] === "pull" && method === "POST") {
        const force = !!(await body()).force; // 切换日历后的第一次完整读取：网页会连续呼叫直到 done
        later(ensureWatch(gu, siteUrl)); // 确保 Google 有变更会马上通知（已开通就不做事）
        later(retryFailedSyncs(siteUrl, gu)); // 之前同步失败的行程自动再试
        later(retryPendingDeletes(gu)); // 之前从 Google 删不掉的再试
        return Response.json(await pullFromGoogle(gu, siteUrl, { minSeconds: force ? 0 : 15 }));
      }
      if (seg[1] === "sync-all" && method === "POST") {
        // 今天到 2029-12-31、还没写进 Google 的活动 → 写进去（没有对应的 → 主日历）。每次约 45 秒，done: false 就再呼叫一次
        return Response.json(await syncAll(gu, siteUrl));
      }
    }

    // ---------- 管理员 ----------
    if (r === "admin") {
      mustCalAdmin();
      // 申请成为这个日历的管理员：创建者批准 / 拒绝
      if (seg[1] === "requests" && !seg[2] && method === "GET") return Response.json(await withAvatar(await db.listAdminRequests(calId), "user_id"));
      if (seg[1] === "requests" && seg[2] && method === "POST") {
        mustOwner();
        const approve = !!(await body()).approve;
        const d: any = await db.decideAdminRequest(Number(seg[2]), approve, me.id, calId);
        if (!d) notFound();
        if (approve) {
          await db.setCalendarAdmin(calId, d.user_id, true);
          await act("admin_added", (await db.getUser(d.user_id))?.name || "");
        }
        await db.readNotificationsByRef(`admin_request:${seg[2]}`);
        return Response.json({ ok: true, requests: await withAvatar(await db.listAdminRequests(calId), "user_id") });
      }
      // 管理员名单 = 这个日历里的创建者 + 管理员
      if (seg[1] === "list" && !seg[2] && method === "GET") {
        return Response.json(await withAvatar((await db.listCalendarPeople(calId)).filter((u: any) => u.admin)
          .map((u: any) => ({ id: u.id, name: u.name, email: u.email, emoji: u.emoji, color: u.color, avatar_v: u.avatar_v, owner: u.role === "owner" }))));
      }
      // 创建者设定 / 取消管理员
      if (seg[1] === "list" && seg[2] && (method === "PUT" || method === "DELETE")) {
        mustOwner();
        const uid = Number(seg[2]);
        const u: any = (await db.listCalendarPeople(calId)).find((x: any) => x.id === uid);
        if (!u || u.role === "owner") notFound();
        const on = method === "PUT";
        await db.setCalendarAdmin(calId, uid, on);
        await act(on ? "admin_added" : "admin_removed", u.name);
        return Response.json({ ok: true });
      }
    }

    // ---------- 设置 ----------
    if (r === "settings") {
      if (method === "GET" && !seg[1]) {
        const s = await getSettings();
        return Response.json({ timezone: cur.timezone || s.timezone, icsUrl: `${apiBase()}/api/cal/${await sign("ics")}.ics?lang=${encodeURIComponent(normLang(me.lang))}` });
      }
      if (seg[1] === "timezone" && method === "PUT") {
        mustOwner(); // 时区只有日历创建者可以改（只改这个日历）
        const tz = String((await body()).timezone || "");
        try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new Error("无效的时区"); }
        await db.setCalendarTz(calId, tz);
        return Response.json({ ok: true, timezone: tz });
      }
    }

    // ---------- Claude 助手 ----------
    if (r === "chat" && method === "POST") {
      const form = await req.formData();
      const history = JSON.parse(String(form.get("history") || "[]"));
      const saved = await savePhotos(form.getAll("photos") as File[], null, who);
      const { timezone } = await getSettings();
      const reply = await chat(history, String(form.get("message") || ""),
        saved.map((p: any) => ({ id: p.id, mime: p.mime, data: Buffer.from(p._buf).toString("base64") })), timezone, who, lang,
        { changed: (eid) => sync(eid), deleted: (m) => later(deleteGoogleEvents(m)),
          calendarId: calId, readable: myCals.map((c) => c.id), writable: myCals.filter((c) => c.role !== "viewer").map((c) => c.id) });
      return Response.json({ reply, photos: strip(saved) });
    }

    return notFound();
  } catch (err: any) {
    const status = err instanceof HttpError || err instanceof AuthError ? err.status : isDbDown(err) ? 503 : 400;
    if (!(err instanceof HttpError) && !(err instanceof AuthError)) console.error(err);
    return Response.json({ error: tr(isDbDown(err) ? "系统维修中，请稍后再试" : String(err?.message || err), lang), ...(err instanceof HttpError && err.code ? { code: err.code } : {}) }, { status });
  }
}
