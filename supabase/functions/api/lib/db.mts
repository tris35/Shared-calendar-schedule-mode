// 资料层：Supabase Postgres（Edge Function 会自动提供 SUPABASE_DB_URL）
import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "./env.mts";

let _pool: pg.Pool | null = null;
function pool() {
  if (!_pool) {
    const cs = env("TEST_DB_URL") || env("SUPABASE_DB_URL");
    if (!cs) throw new Error("没有设定资料库（SUPABASE_DB_URL）");
    _pool = new pg.Pool({ connectionString: cs, max: 3, idleTimeoutMillis: 10_000 });
    _pool.on("error", (e: Error) => console.error("[db]", e));
  }
  return _pool;
}
// ---------- 交易（transaction）：几句 SQL 要一起成功、一起失败 ----------
// 交易里面呼叫的所有 db 函数，自动用同一条连线（AsyncLocalStorage 记住现在的交易），不会有哪一句跑到交易外面。
// 交易里不可以连网络（Google、寄信、照片空间、手机通知）：连线池只有 3 条，网络慢会卡住别人 → assertNoTx() 会直接报错。
type TxStore = { client: pg.PoolClient; done: boolean; id: number };
const txStore = new AsyncLocalStorage<TxStore>();
let txSeq = 0;
/** 现在是不是在交易里（测试用） */
export const inTx = () => { const s = txStore.getStore(); return !!s && !s.done; };
/** 网络呼叫前检查：交易里不可以连网络 */
export function assertNoTx(what: string) {
  if (inTx()) throw new Error(`交易里不可以连网络：${what}`);
}
// 统一执行参数化查询（$1, $2 …）：在交易里 → 用交易的连线；否则用连接池
async function q(text: string, params: any[] = []): Promise<any[]> {
  const s = txStore.getStore();
  const r: any = s && !s.done ? await s.client.query(text, params) : await pool().query(text, params);
  return r.rows;
}
const toText = (strings: TemplateStringsArray) => strings.reduce((acc, s, i) => acc + s + (i < strings.length - 1 ? "$" + (i + 1) : ""), "");
// sql`... ${value} ...` 自动变成参数化查询，防止 SQL 注入
const sql = (strings: TemplateStringsArray, ...values: any[]) => q(toText(strings), values);

/** 可以再试一次的资料库错误：等锁太久（55P03）、互相等待（40P01）、序列化失败（40001） */
const retryable = (e: any) => ["55P03", "40P01", "40001"].includes(String(e?.code || ""));
export class TxBusy extends Error { code = "tx_busy"; constructor() { super("资料正在被别人修改，请稍后再试"); } }
/**
 * 在一个交易里执行 fn。失败 → 全部复原；连线一定会还回去。
 * 等锁最多 5 秒；等锁太久或互相等待 → 整个再试一次，还是不行 → TxBusy（回 503，网页会留着再送）。
 * 不可以在交易里再开交易。
 */
export async function tx<T>(fn: () => Promise<T>, opts: { lockTimeout?: string; retry?: boolean } = {}): Promise<T> {
  if (inTx()) throw new Error("交易里不可以再开交易");
  for (let attempt = 0; ; attempt++) {
    const client = await pool().connect();
    const store: TxStore = { client, done: false, id: ++txSeq };
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL lock_timeout = '${opts.lockTimeout || "5s"}'`);
      await client.query("SET LOCAL statement_timeout = '15s'");
      const out = await txStore.run(store, fn);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      if (retryable(e) && attempt === 0 && opts.retry !== false) continue;
      if (retryable(e)) throw new TxBusy();
      throw e;
    } finally {
      store.done = true; // 交易结束后，在交易里开始的背景工作改用连接池
      client.release();
    }
  }
}

const iso = (v: any) => (v == null || v === "" ? null : new Date(v).toISOString());
// DATE 栏位（pg 读成当地午夜的 Date）→ "YYYY-MM-DD"
const ymdOf = (v: any) => (v == null || v === "" ? null : v instanceof Date
  ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : String(v).slice(0, 10));
function toIso(v: any) {
  if (v == null || v === "") return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`无效时间: ${v}`);
  return d.toISOString();
}
const clean = (s: any, max = 2000) => (s == null ? null : String(s).trim().slice(0, max) || null);

// Google 日历的 11 种活动颜色（label 存 Google 的 colorId）
// App 里显示的是亮色（萤光笔一样的 highlight 颜色，网页用半透明）；Google 日历上仍是 Google 自己的 11 种颜色
export const LABELS: Record<string, { name: string; hex: string; google?: string; order: number }> = {
  // Google 日历的颜色（名字、颜色都跟 Google 一样）。1–11 = Google 活动颜色（API 只能用这 11 种）
  "1": { name: "Lavender", hex: "#7986cb", order: 17 }, "2": { name: "Sage", hex: "#33b679", order: 13 }, "3": { name: "Grape", hex: "#8e24aa", order: 21 },
  "4": { name: "Flamingo", hex: "#e67c73", order: 3 }, "5": { name: "Banana", hex: "#f6bf26", order: 8 }, "6": { name: "Tangerine", hex: "#f4511e", order: 5 },
  "7": { name: "Peacock", hex: "#039be5", order: 15 }, "8": { name: "Graphite", hex: "#616161", order: 23 }, "9": { name: "Blueberry", hex: "#3f51b5", order: 18 },
  "10": { name: "Basil", hex: "#0b8043", order: 12 }, "11": { name: "Tomato", hex: "#d50000", order: 4 },
  // Google 新的 13 种：App 里用一样的颜色；同步到 Google 时用最接近的那一种（google）
  "12": { name: "Beetroot", hex: "#ad1457", google: "3", order: 1 }, "13": { name: "Cherry Blossom", hex: "#d81b60", google: "4", order: 2 },
  "14": { name: "Pumpkin", hex: "#ef6c00", google: "6", order: 6 }, "15": { name: "Mango", hex: "#f09300", google: "6", order: 7 },
  "16": { name: "Citron", hex: "#e4c441", google: "5", order: 9 }, "17": { name: "Avocado", hex: "#c0ca33", google: "5", order: 10 },
  "18": { name: "Pistachio", hex: "#7cb342", google: "2", order: 11 }, "19": { name: "Eucalyptus", hex: "#009688", google: "10", order: 14 },
  "20": { name: "Cobalt", hex: "#4285f4", google: "9", order: 16 }, "21": { name: "Wisteria", hex: "#b39ddb", google: "1", order: 19 },
  "22": { name: "Amethyst", hex: "#9e69af", google: "3", order: 20 }, "23": { name: "Cocoa", hex: "#795548", google: "8", order: 22 },
  "24": { name: "Birch", hex: "#a79b8e", google: "8", order: 24 },
};
/** App 的颜色 → Google 日历的 colorId（1–11） */
export const googleColor = (label: any) => (label && LABELS[String(label)] ? (LABELS[String(label)] as any).google || String(label) : null);

function outEvent(e: any) {
  if (!e) return e;
  return {
    ...e, start: iso(e.start), end: iso(e.end), created_at: iso(e.created_at),
    all_day: e.all_day ? 1 : 0, remind: e.remind ? 1 : 0,
    color: e.label && LABELS[e.label] ? LABELS[e.label].hex : e.source_color || null, // 自己的颜色，或 Google 日历的颜色
    photo_count: Number(e.photo_count ?? 0), memo_count: Number(e.memo_count ?? 0),
    series_date: ymdOf(e.series_date),
  };
}
const outRow = (r: any) => (r ? { ...r, created_at: iso(r.created_at) } : r);

// ---------- 行程 ----------
const EVENT_COLS = `e.*, m.name AS member_name, m.color AS member_color, m.emoji AS member_emoji,
  cu.name AS creator_name, cu.emoji AS creator_emoji, cu.color AS creator_color,
  pu.name AS person_name, pu.emoji AS person_emoji,
  (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id)::int AS photo_count,
  (SELECT COUNT(*) FROM comments cm WHERE cm.event_id = e.id AND cm.photo_id IS NULL)::int AS memo_count`;

export async function listEvents({ from, to, q: keyword, calendarId }: { from?: string; to?: string; q?: string; calendarId?: number | null } = {}) {
  const rows = await q(
    `SELECT ${EVENT_COLS} FROM events e LEFT JOIN members m ON m.id = e.member_id LEFT JOIN users cu ON cu.id = e.created_by_id LEFT JOIN users pu ON pu.id = e.person_id
     WHERE ($1::timestamptz IS NULL OR COALESCE(e."end", e.start) >= $1) AND ($2::timestamptz IS NULL OR e.start < $2)
       AND ($3::text IS NULL OR e.title ILIKE '%' || $3 || '%' OR e.notes ILIKE '%' || $3 || '%')
       AND ($4::int IS NULL OR e.calendar_id = $4) AND e.deleted_at IS NULL
     ORDER BY e.start`,
    [from ? toIso(from) : null, to ? toIso(to) : null, keyword || null, calendarId ?? null],
  );
  return rows.map(outEvent);
}

export async function getEvent(id: number) {
  const rows = await q(`SELECT ${EVENT_COLS} FROM events e LEFT JOIN members m ON m.id = e.member_id LEFT JOIN users cu ON cu.id = e.created_by_id LEFT JOIN users pu ON pu.id = e.person_id WHERE e.id = $1`, [id]);
  return outEvent(rows[0]) ?? null;
}

function checkLabel(label: any) {
  if (label == null || label === "") return null;
  if (!LABELS[String(label)]) throw new Error("无效的颜色标签");
  return String(label);
}

// ---------- 地点、网址、提醒 ----------
const REM_UNITS = ["min", "hour", "day", "week"];
/** 提醒：最多 5 个（Google 也是最多 5 个）；[] = 不提醒；undefined = 不改 */
export function cleanReminders(r: any): { n: number; u: string }[] | null | undefined {
  if (r === undefined) return undefined;
  if (r === null) return null;
  if (!Array.isArray(r)) throw new Error("提醒设定不正确");
  const out: { n: number; u: string }[] = [];
  for (const x of r) {
    const n = Number(x?.n), u = String(x?.u || "");
    if (!REM_UNITS.includes(u) || !Number.isInteger(n) || n < 0 || n > 99) throw new Error("提醒设定不正确");
    if (!out.some((y) => y.n === n && y.u === u)) out.push({ n, u });
  }
  if (out.length > 5) throw new Error("提醒最多 5 个");
  return out;
}
/** 网址：没写 http 的自动加 https:// */
export function cleanUrl(v: any) {
  const s = clean(v, 1000);
  if (!s) return null;
  const u = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try { new URL(u); } catch { throw new Error("网址不正确"); }
  return u;
}
const remJson = (r: any) => (r == null ? null : JSON.stringify(r));
/** 活动的时区：要是真的 IANA 时区（例如 America/New_York），否则当作没有（跟日历） */
export function cleanTimeZone(z: any): string | null {
  const s = String(z ?? "").trim();
  if (!s || s.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(s)) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: s }); return s; } catch { return null; }
}

export async function createEvent(e: any, author?: string | null) {
  const title = clean(e.title, 300);
  if (!title) throw new Error("请填写标题");
  const start = toIso(e.start), end = toIso(e.end);
  if (!start) throw new Error("请填写开始时间");
  if (end && end < start) throw new Error("结束时间不能早于开始时间");
  const rem = cleanReminders(e.reminders);
  const [r] = await sql`INSERT INTO events (title, start, "end", all_day, notes, label, member_id, remind, created_by, calendar_id, location, url, reminders, time_zone)
    VALUES (${title}, ${start}, ${end}, ${!!e.all_day}, ${clean(e.notes, 5000)}, ${checkLabel(e.label)},
            ${e.member_id ?? null}, ${e.remind === undefined ? true : !!e.remind}, ${clean(author, 60)}, ${e.calendar_id ?? null},
            ${clean(e.location, 300)}, ${cleanUrl(e.url)}, ${remJson(rem ?? null)}::jsonb, ${e.all_day ? null : cleanTimeZone(e.time_zone)})
    RETURNING id`;
  await logEvent(r.id, author, "created");
  return getEvent(r.id);
}

// 变更纪录存代码（"updated:title,time"），显示时依各人的语言翻译
const FIELD_CODES: Record<string, string> = { title: "title", start: "time", end: "time", all_day: "time", time_zone: "time", notes: "notes", label: "label", member_id: "member", remind: "remind", reminders: "remind", location: "location", url: "url" };

export async function updateEvent(id: number, e: any, author?: string | null) {
  const old = await getEvent(id);
  if (!old) return null;
  const next: any = {
    title: e.title !== undefined ? clean(e.title, 300) : old.title,
    start: e.start !== undefined ? toIso(e.start) : old.start,
    end: e.end !== undefined ? toIso(e.end) : old.end,
    all_day: e.all_day !== undefined ? !!e.all_day : !!old.all_day,
    notes: e.notes !== undefined ? clean(e.notes, 5000) : old.notes,
    label: e.label !== undefined ? checkLabel(e.label) : old.label,
    member_id: e.member_id !== undefined ? e.member_id : old.member_id,
    remind: e.remind !== undefined ? !!e.remind : !!old.remind,
    location: e.location !== undefined ? clean(e.location, 300) : old.location ?? null,
    url: e.url !== undefined ? cleanUrl(e.url) : old.url ?? null,
    reminders: e.reminders !== undefined ? cleanReminders(e.reminders) : old.reminders ?? null,
    time_zone: e.time_zone !== undefined ? cleanTimeZone(e.time_zone) : old.time_zone ?? null,
  };
  if (next.all_day) next.time_zone = null; // 全天活动没有时区
  if (!next.title) throw new Error("请填写标题");
  if (!next.start) throw new Error("请填写开始时间");
  if (next.end && next.end < next.start) throw new Error("结束时间不能早于开始时间");
  await sql`UPDATE events SET title = ${next.title}, start = ${next.start}, "end" = ${next.end}, all_day = ${next.all_day},
    notes = ${next.notes}, label = ${next.label}, member_id = ${next.member_id}, remind = ${next.remind},
    location = ${next.location}, url = ${next.url}, reminders = ${remJson(next.reminders)}::jsonb, time_zone = ${next.time_zone} WHERE id = ${id}`;
  // 变更纪录：「修改了标题、时间」
  const prev: any = { ...old, all_day: !!old.all_day, remind: !!old.remind };
  // 只记录看得懂的栏位；没变就不记录
  const norm = (k: string, v: any) => (v == null || v === "" ? null : k === "reminders" ? JSON.stringify(v) : v);
  const changed = [...new Set(Object.keys(next).filter((k) => norm(k, next[k]) !== norm(k, prev[k])).map((k) => FIELD_CODES[k]).filter(Boolean))];
  if (changed.length) await logEvent(id, author, `updated:${changed.join(",")}`);
  return getEvent(id);
}

/** 删除 = 放进回收站（5 天内可以复原）；Google 上的对应也拿掉（复原时会重新建立） */
export async function deleteEvent(id: number, by: number | null = null) {
  const r = await sql`UPDATE events SET deleted_at = NOW(), deleted_by = ${by} WHERE id = ${id} AND deleted_at IS NULL RETURNING id`;
  if (r.length) await sql`DELETE FROM event_google WHERE event_id = ${id}`;
  return r.length > 0;
}
export const TRASH_DAYS = 5;
export async function listTrash(calendarId: number) {
  return (await sql`SELECT e.id, e.title, e.start, e.all_day, e.label, e.deleted_at, COALESCE(u.name, ${UNKNOWN_USER}) AS deleted_by_name, u.emoji AS deleted_by_emoji
    FROM events e LEFT JOIN users u ON u.id = e.deleted_by
    WHERE e.calendar_id = ${calendarId} AND e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC LIMIT 200`)
    .map((r: any) => ({ ...r, start: iso(r.start), deleted_at: iso(r.deleted_at), all_day: r.all_day ? 1 : 0 }));
}
export async function restoreEvent(id: number) {
  return (await sql`UPDATE events SET deleted_at = NULL, deleted_by = NULL WHERE id = ${id} AND deleted_at IS NOT NULL RETURNING id`).length > 0;
}
/** 回收站超过 5 天的：真的删掉，回传要删的照片档案 */
export async function purgeTrash() {
  const old = await sql`SELECT id FROM events WHERE deleted_at < NOW() - make_interval(days => ${TRASH_DAYS})`;
  if (!old.length) return [];
  const ids = old.map((r: any) => r.id);
  const keys = [...(await sql`SELECT blob_key FROM photos WHERE event_id = ANY(${ids}::int[])`), ...(await sql`SELECT blob_key FROM event_files WHERE event_id = ANY(${ids}::int[])`)].map((r: any) => r.blob_key);
  await sql`DELETE FROM events WHERE id = ANY(${ids}::int[])`;
  return keys;
}

// ---------- 给客户的 WhatsApp ----------
/** 还没发、开着自动发送、未来 3 天内开始的行程 */
// ---------- Schedule Mode：通讯录里的 booking number ----------
/** 这个帐号的通讯录对照表整个换成新的 */
/** 未来几天开始的行程（withPast = 也包括今天已经开始的，给清单显示） */
/** 从通讯录找到客户 → 填上电话、名字、提醒内容（电话换了 → 之后会重新发） */
/** 「WhatsApp 提醒」页签：通讯录找不到电话 → 员工自己输入（之后通讯录不会覆盖） */
/** 改了提醒内容 → 还没发出的自动提醒也一起换 */
/** 找不到 / 找到多个联络人：清掉之前自动填的电话，记下原因 */

/** 抢占发送（避免重复发）；force = 手动「立即发送」 */
// ---------- 登录错误次数限制 ----------
export async function loginFailures(email: string, ip: string) {
  const [r] = await sql`SELECT COUNT(*) FILTER (WHERE email = ${email})::int AS by_email, COUNT(*) FILTER (WHERE ip = ${ip})::int AS by_ip
    FROM login_attempts WHERE at > NOW() - INTERVAL '15 minutes' AND (email = ${email} OR ip = ${ip})`;
  return { byEmail: Number(r?.by_email || 0), byIp: Number(r?.by_ip || 0) };
}
export async function addLoginFailure(email: string, ip: string) {
  await sql`INSERT INTO login_attempts (email, ip) VALUES (${email}, ${ip})`;
  await sql`DELETE FROM login_attempts WHERE at < NOW() - INTERVAL '1 day'`; // 只留一天
}
export async function clearLoginFailures(email: string) {
  await sql`DELETE FROM login_attempts WHERE email = ${email}`;
}

export async function getUser(id: number) {
  return (await sql`SELECT * FROM users WHERE id = ${id}`)[0] ?? null;
}
export async function getUserByEmail(email: string) {
  return (await sql`SELECT * FROM users WHERE email = ${email}`)[0] ?? null;
}
export async function createUser(u: { email: string; name: string; password_hash: string; lang: string }) {
  return (await sql`INSERT INTO users (email, name, password_hash, lang) VALUES (${u.email}, ${u.name}, ${u.password_hash}, ${u.lang}) RETURNING *`)[0];
}
export async function setUserLang(id: number, lang: string) {
  await sql`UPDATE users SET lang = ${lang} WHERE id = ${id} OR link_owner = ${id}`;
}
export async function setUserPassword(id: number, hash: string) {
  await sql`UPDATE users SET password_hash = ${hash} WHERE id = ${id}`;
}
/** 注册时把名字加进「成员」（已有同名就不加） */
export async function ensureMember(name: string, calendarId: number) {
  const found = await sql`SELECT id FROM members WHERE LOWER(name) = LOWER(${name}) AND calendar_id = ${calendarId}`;
  if (!found.length) await createMember({ name }, calendarId);
}

// ---------- 每个人的 Google 日历连接 ----------
export async function getGoogleLink(userId: number) {
  return (await sql`SELECT * FROM google_links WHERE user_id = ${userId}`)[0] ?? null;
}
export async function listGoogleLinks() {
  return sql`SELECT * FROM google_links ORDER BY user_id`;
}
export async function saveGoogleLink(l: { user_id: number; gmail: string; refresh_token: string; calendar_id: string }) {
  await sql`INSERT INTO google_links (user_id, gmail, refresh_token, calendar_id) VALUES (${l.user_id}, ${l.gmail}, ${l.refresh_token}, ${l.calendar_id})
    ON CONFLICT (user_id) DO UPDATE SET gmail = EXCLUDED.gmail, refresh_token = EXCLUDED.refresh_token, calendar_id = EXCLUDED.calendar_id`;
}
export async function deleteGoogleLink(userId: number) {
  await sql`DELETE FROM event_google WHERE user_id = ${userId}`;
  await sql`DELETE FROM google_calendars WHERE user_id = ${userId}`;
  await sql`DELETE FROM google_links WHERE user_id = ${userId}`;
}
/** 改成同步另一个 Google 日历：换日历、清掉旧的对应和同步位置 */
export async function switchGoogleCalendar(userId: number, calendarId: string, name: string | null) {
  await sql`DELETE FROM event_google WHERE user_id = ${userId}`;
  await sql`DELETE FROM google_calendars WHERE user_id = ${userId}`;
  await sql`UPDATE google_links SET calendar_id = ${calendarId}, calendar_name = ${name}, sync_token = NULL, last_pull_at = NULL, watch_id = NULL, watch_resource = NULL, watch_expires = NULL WHERE user_id = ${userId}`;
}
export async function clearEventGoogle(userId: number) {
  await sql`DELETE FROM event_google WHERE user_id = ${userId}`;
}
export async function getEventGoogle(eventId: number, userId: number) {
  return (await sql`SELECT * FROM event_google WHERE event_id = ${eventId} AND user_id = ${userId}`)[0] ?? null;
}
export async function listEventGoogle(eventId: number) {
  return sql`SELECT * FROM event_google WHERE event_id = ${eventId}`;
}
export async function setEventGoogle(eventId: number, userId: number, f: { google_event_id: string; calendar_id?: string | null; error?: string | null; etag?: string | null }) {
  await sql`INSERT INTO event_google (event_id, user_id, google_event_id, calendar_id, synced_at, error, etag, seen_at)
    VALUES (${eventId}, ${userId}, ${f.google_event_id}, ${f.calendar_id ?? null}, ${f.error ? null : new Date().toISOString()}, ${f.error ?? null}, ${f.etag ?? null}, NOW())
    ON CONFLICT (event_id, user_id) DO UPDATE SET google_event_id = EXCLUDED.google_event_id, seen_at = NOW(),
      calendar_id = COALESCE(EXCLUDED.calendar_id, event_google.calendar_id),
      synced_at = COALESCE(EXCLUDED.synced_at, event_google.synced_at), error = EXCLUDED.error,
      etag = COALESCE(EXCLUDED.etag, event_google.etag)`;
}
/** 一次改很多活动：先全部标成「等待同步」，慢慢一个一个同步；没做完的由自动重试接手 */
export async function markSyncPending(eventIds: number[]) {
  if (eventIds.length) await sql`UPDATE event_google g SET error = '等待同步' FROM events e, google_links l
    WHERE g.event_id = ANY(${eventIds}::int[]) AND e.id = g.event_id AND l.user_id = g.user_id AND l.app_calendar_id = e.calendar_id`;
}
/** 同步到 Google 失败的行程（自动重试用） */
export async function listFailedSyncs(userId: number | null, limit = 10) {
  return userId == null
    ? sql`SELECT event_id, user_id FROM event_google WHERE error IS NOT NULL ORDER BY event_id LIMIT ${limit}`
    : sql`SELECT event_id, user_id FROM event_google WHERE error IS NOT NULL AND user_id = ${userId} ORDER BY event_id LIMIT ${limit}`;
}

/** 这本 Google 日历读进来的所有行程（google 活动 ID → App 行程） */
// 旧的对应可能没有记 calendar_id（= 主日历）
export async function listCalMappings(userId: number, calendarId: string) {
  return sql`SELECT event_id, google_event_id, etag FROM event_google WHERE user_id = ${userId}
    AND COALESCE(calendar_id, (SELECT calendar_id FROM google_links WHERE user_id = ${userId})) = ${calendarId}`;
}
/** 这一轮在 Google 上还看得到的活动 */
export async function markGoogleSeen(userId: number, calendarId: string, ids: string[]) {
  if (!ids.length) return;
  await sql`UPDATE event_google SET seen_at = NOW() WHERE user_id = ${userId} AND google_event_id = ANY(${ids})
    AND COALESCE(calendar_id, (SELECT calendar_id FROM google_links WHERE user_id = ${userId})) = ${calendarId}`;
}
/** 这一轮读完，这段时间里没再看到的（Google 已经没有了） */
export async function unseenGoogleEvents(userId: number, calendarId: string, passStart: Date, from: string, to: string) {
  return sql`SELECT eg.event_id FROM event_google eg JOIN events e ON e.id = eg.event_id
    WHERE eg.user_id = ${userId}
      AND COALESCE(eg.calendar_id, (SELECT calendar_id FROM google_links WHERE user_id = ${userId})) = ${calendarId}
      AND eg.synced_at IS NOT NULL AND eg.error IS NULL -- 还没成功写进 Google 的 App 行程不算
      AND COALESCE(eg.seen_at, 'epoch') < ${passStart.toISOString()}
      AND e.start >= ${from} AND e.start < ${to}`;
}

// ---------- 每个人同步的所有 Google 日历（「我的日历」） ----------
export async function listGoogleCals(userId: number) {
  return sql`SELECT * FROM google_calendars WHERE user_id = ${userId} ORDER BY calendar_id`;
}
export async function upsertGoogleCal(userId: number, calendarId: string, name: string | null, color: string | null = null, enabled = true) {
  await sql`INSERT INTO google_calendars (user_id, calendar_id, name, color, enabled) VALUES (${userId}, ${calendarId}, ${name}, ${color}, ${enabled})
    ON CONFLICT (user_id, calendar_id) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color`;
}
/** 行程来自哪个 Google 日历 → 记下那个日历的颜色 */
export async function applyCalendarColors(userId: number) {
  await sql`UPDATE events e SET source_color = gc.color
    FROM event_google eg JOIN google_calendars gc ON gc.user_id = eg.user_id AND gc.calendar_id = eg.calendar_id
    WHERE eg.event_id = e.id AND eg.user_id = ${userId} AND e.source_color IS DISTINCT FROM gc.color`;
}
/** 日历在 Google 被删除了：只拿掉对应（App 里的行程保留） */
export async function removeGoogleCal(userId: number, calendarId: string) {
  await sql`DELETE FROM event_google WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
  await sql`DELETE FROM google_calendars WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
}
export async function setCalSync(userId: number, calendarId: string, syncToken: string | null) {
  await sql`UPDATE google_calendars SET sync_token = ${syncToken} WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
}
export async function setCalWatch(userId: number, calendarId: string, w: { id: string | null; resource: string | null; expires: Date | null }) {
  await sql`UPDATE google_calendars SET watch_id = ${w.id}, watch_resource = ${w.resource}, watch_expires = ${w.expires}
    WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
}
export async function setCalEnabled(userId: number, calendarId: string, enabled: boolean) {
  return (await sql`UPDATE google_calendars SET enabled = ${enabled}, sync_token = NULL
    WHERE user_id = ${userId} AND calendar_id = ${calendarId} RETURNING *`)[0] ?? null;
}
/** 不再同步某个 Google 日历（取消勾选 / 在 Google 不见了）：只拿掉对应和双胞胎，App 的活动、照片、留言全部保留。回传失去对应的活动 */
export async function forgetGoogleCalendar(userId: number, calendarId: string) {
  const rows = await sql`DELETE FROM event_google WHERE user_id = ${userId} AND calendar_id = ${calendarId} RETURNING event_id`;
  await sql`DELETE FROM google_twins WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
  return [...new Set(rows.map((r: any) => Number(r.event_id)))];
}
/** 这段时间里还没写进这个人 Google（没有对应，或上次失败）的活动 */
export async function eventsNeedingGoogle(userId: number, calendarId: number, from: string, to: string, mainCalendar: string) {
  return (await sql`SELECT e.id FROM events e WHERE e.calendar_id = ${calendarId} AND e.deleted_at IS NULL
    AND e.start >= ${from} AND e.start < ${to}
    AND NOT EXISTS (SELECT 1 FROM event_google g WHERE g.event_id = e.id AND g.user_id = ${userId} AND g.error IS NULL)
    AND NOT EXISTS (SELECT 1 FROM event_google g WHERE g.event_id = e.id AND g.user_id = ${userId} AND g.calendar_id IS NOT NULL AND g.calendar_id <> ${mainCalendar})
    ORDER BY e.start, e.id`).map((r: any) => Number(r.id));
}
// ---------- 还没从 Google 删成功的（自动再试；读取时略过） ----------
export async function addPendingDeletes(rows: { user_id: number; calendar_id: string; google_event_id: string }[]) {
  for (const r of rows) await sql`INSERT INTO google_pending_deletes (user_id, calendar_id, google_event_id) VALUES (${r.user_id}, ${r.calendar_id}, ${r.google_event_id})
    ON CONFLICT (user_id, calendar_id, google_event_id) DO NOTHING`;
}
export async function removePendingDelete(userId: number, calendarId: string, googleEventId: string) {
  await sql`DELETE FROM google_pending_deletes WHERE user_id = ${userId} AND calendar_id = ${calendarId} AND google_event_id = ${googleEventId}`;
}
export async function failPendingDelete(userId: number, calendarId: string, googleEventId: string, error: string) {
  await sql`UPDATE google_pending_deletes SET tries = tries + 1, last_error = ${error}
    WHERE user_id = ${userId} AND calendar_id = ${calendarId} AND google_event_id = ${googleEventId}`;
}
export async function listPendingDeletes(userId: number | null, limit = 20) {
  return userId == null
    ? sql`SELECT user_id, calendar_id, google_event_id FROM google_pending_deletes ORDER BY tries, created_at LIMIT ${limit}`
    : sql`SELECT user_id, calendar_id, google_event_id FROM google_pending_deletes WHERE user_id = ${userId} ORDER BY tries, created_at LIMIT ${limit}`;
}
export async function pendingDeleteIds(userId: number, calendarId: string) {
  return new Set((await sql`SELECT google_event_id FROM google_pending_deletes WHERE user_id = ${userId} AND calendar_id = ${calendarId}`).map((r: any) => String(r.google_event_id)));
}
export async function hasCalWatch(userId: number, channel: string) {
  return (await sql`SELECT 1 FROM google_calendars WHERE user_id = ${userId} AND watch_id = ${channel}`).length > 0;
}
export async function setLinkSync(userId: number, f: { sync_token?: string | null; pulled?: boolean }) {
  if (f.sync_token !== undefined) await sql`UPDATE google_links SET sync_token = ${f.sync_token} WHERE user_id = ${userId}`;
  if (f.pulled) await sql`UPDATE google_links SET last_pull_at = NOW() WHERE user_id = ${userId}`;
}
/** 抢占「从 Google 读取」：距离上次超过 minSeconds 秒才执行（避免同时重复读取） */
export async function claimPull(userId: number, minSeconds: number) {
  const r = await sql`UPDATE google_links SET last_pull_at = NOW()
    WHERE user_id = ${userId} AND (last_pull_at IS NULL OR last_pull_at < NOW() - (${minSeconds} || ' seconds')::interval) RETURNING user_id`;
  return r.length > 0;
}


// Google 推送通知
export async function setWatch(userId: number, w: { id: string | null; resource: string | null; expires: Date | null }) {
  await sql`UPDATE google_links SET watch_id = ${w.id}, watch_resource = ${w.resource}, watch_expires = ${w.expires} WHERE user_id = ${userId}`;
}
// 读取锁：同一个人同一时间只有一个读取在跑；其他通知只标记「要再读一次」
export async function requestPull(userId: number) {
  await sql`UPDATE google_links SET pull_again = TRUE WHERE user_id = ${userId}`;
}
export async function takePullLease(userId: number) {
  const r = await sql`UPDATE google_links SET pull_lease = NOW() + INTERVAL '60 seconds'
    WHERE user_id = ${userId} AND (pull_lease IS NULL OR pull_lease < NOW()) RETURNING user_id`;
  return r.length > 0;
}
/** 还在读 Google：把锁再延长 60 秒，避免另一次同步同时开始（同时读会建立重复的行程） */
export async function extendPullLease(userId: number) {
  await sql`UPDATE google_links SET pull_lease = NOW() + INTERVAL '60 seconds' WHERE user_id = ${userId} AND pull_lease IS NOT NULL`;
}
// ---------- 两个 Google 日历里的同一个活动（双胞胎）：App 只显示一笔，Google 不动 ----------
export async function listTwins(userId: number, calendarId: string) {
  return sql`SELECT google_event_id, event_id, etag FROM google_twins WHERE user_id = ${userId} AND calendar_id = ${calendarId}`;
}
export async function addTwin(userId: number, calendarId: string, googleEventId: string, eventId: number, etag: string | null) {
  await sql`INSERT INTO google_twins (user_id, calendar_id, google_event_id, event_id, etag) VALUES (${userId}, ${calendarId}, ${googleEventId}, ${eventId}, ${etag})
    ON CONFLICT (user_id, calendar_id, google_event_id) DO UPDATE SET event_id = EXCLUDED.event_id, etag = EXCLUDED.etag`;
}
export async function removeTwin(userId: number, calendarId: string, googleEventId: string) {
  await sql`DELETE FROM google_twins WHERE user_id = ${userId} AND calendar_id = ${calendarId} AND google_event_id = ${googleEventId}`;
}
/** 双胞胎还一样吗（标题、时间） */
export async function sameAsEvent(eventId: number, g: { title: string; start: string; end: string | null; all_day: boolean }) {
  const [r] = await sql`SELECT 1 FROM events WHERE id = ${eventId} AND deleted_at IS NULL AND btrim(title) = btrim(${g.title}) AND start = ${g.start}::timestamptz
    AND "end" IS NOT DISTINCT FROM ${g.end}::timestamptz AND all_day = ${g.all_day}`;
  return !!r;
}
/**
 * App 里已经有一模一样的活动（同日历、同标题、同时间、同全天）→ Google 那笔不另外读进来（当作双胞胎）
 * 例如 Google 上旧的重复行程、或另一个 Google 帐号里一样的活动。已经对应到这个 Google 日历的不算（那是另一笔真的活动）
 */
export async function findSeriesTwin(calendarId: number | null, g: { title: string; start: string; all_day: boolean }, googleCalendarId: string) {
  const [r] = await sql`SELECT e.id FROM events e WHERE e.calendar_id IS NOT DISTINCT FROM ${calendarId} AND e.deleted_at IS NULL
    AND btrim(e.title) = btrim(${g.title}) AND e.start = ${g.start}::timestamptz AND e.all_day = ${g.all_day}
    AND NOT EXISTS (SELECT 1 FROM event_google m WHERE m.event_id = e.id AND m.calendar_id = ${googleCalendarId})
    AND NOT EXISTS (SELECT 1 FROM google_twins w WHERE w.event_id = e.id AND w.calendar_id = ${googleCalendarId})
    ORDER BY (e.series_id IS NULL), e.id LIMIT 1`;
  return (r?.id as number) ?? null;
}
/** 这个 Google 活动是不是已经有对应的行程（另一次同步刚建立的） */
export async function findGoogleMapping(userId: number, calendarId: string, googleEventId: string) {
  const [r] = await sql`SELECT eg.event_id, eg.etag FROM event_google eg JOIN events e ON e.id = eg.event_id
    WHERE eg.user_id = ${userId} AND eg.google_event_id = ${googleEventId} AND e.deleted_at IS NULL
      AND COALESCE(eg.calendar_id, (SELECT calendar_id FROM google_links WHERE user_id = ${userId})) = ${calendarId} LIMIT 1`;
  return r || null;
}
export async function clearPullAgain(userId: number) {
  await sql`UPDATE google_links SET pull_again = FALSE WHERE user_id = ${userId}`;
}
/** 没有新通知才放开锁；有新通知回传 false（要再读一次） */
export async function releasePullLease(userId: number, force = false) {
  const r = force
    ? await sql`UPDATE google_links SET pull_lease = NULL WHERE user_id = ${userId} RETURNING user_id`
    : await sql`UPDATE google_links SET pull_lease = NULL WHERE user_id = ${userId} AND pull_again = FALSE RETURNING user_id`;
  return r.length > 0;
}

// ---------- 变更纪录 ----------
export async function logEvent(eventId: number, author: string | null | undefined, action: string) {
  await sql`INSERT INTO event_log (event_id, author, action) VALUES (${eventId}, ${clean(author, 60)}, ${action})`;
}

/** 行程的时间线：留言、照片、变更纪录，按时间排序 */
export async function eventFeed(eventId: number) {
  const [comments, photos, logs, files, reacts] = await Promise.all([
    sql`SELECT id, author, body, created_at FROM comments WHERE event_id = ${eventId} AND photo_id IS NULL`,
    sql`SELECT p.id, p.author, p.caption, p.created_at,
          (SELECT COUNT(*) FROM comments c WHERE c.photo_id = p.id)::int AS comment_count
        FROM photos p WHERE p.event_id = ${eventId}`,
    sql`SELECT id, author, action, created_at FROM event_log WHERE event_id = ${eventId}`,
    sql`SELECT id, name, mime, size, author, created_at FROM event_files WHERE event_id = ${eventId}`,
    sql`SELECT target_type, target_id, user_id, author, emoji FROM event_reactions WHERE event_id = ${eventId} ORDER BY id`,
  ]);
  // 表情回应：[{ emoji, user_id, author }]
  const rx = (type: string, id: number) => reacts.filter((r: any) => r.target_type === type && Number(r.target_id) === Number(id)).map((r: any) => ({ emoji: r.emoji, user_id: Number(r.user_id), author: r.author }));
  const items = [
    ...comments.map((c: any) => ({ type: "comment", id: c.id, author: c.author, body: c.body, created_at: iso(c.created_at), reactions: rx("comment", c.id) })),
    ...photos.map((p: any) => ({ type: "photo", id: p.id, author: p.author, caption: p.caption, comment_count: p.comment_count, created_at: iso(p.created_at), reactions: rx("photo", p.id) })),
    ...files.map((f: any) => ({ type: "file", id: f.id, author: f.author, name: f.name, mime: f.mime, size: Number(f.size), created_at: iso(f.created_at), reactions: rx("file", f.id) })),
    ...logs.map((l: any) => ({ type: "log", id: l.id, author: l.author, body: l.action, created_at: iso(l.created_at) })),
  ];
  const order: Record<string, number> = { log: 0, comment: 1, photo: 2, file: 3 };
  return items.sort((a: any, b: any) => a.created_at.localeCompare(b.created_at) || order[a.type] - order[b.type] || a.id - b.id);
}

/** 表情回应：同一个人同一个表情再按一次 = 拿掉。只能回应这个活动里还在的留言 / 照片 / 文件 */
export async function toggleReaction(eventId: number, type: string, targetId: number, userId: number, author: string | null, emoji: string) {
  const table = ({ comment: "comments", photo: "photos", file: "event_files" } as Record<string, string>)[type];
  if (!table) throw new Error("无效的回应");
  const e = String(emoji || "").trim();
  if (!e || e.length > 16 || /[<>"'&\s]/.test(e)) throw new Error("无效的表情");
  const [ok] = await q(`SELECT 1 FROM ${table} WHERE id = $1 AND event_id = $2`, [targetId, eventId]);
  if (!ok) throw new Error("找不到这则留言");
  const del = await sql`DELETE FROM event_reactions WHERE target_type = ${type} AND target_id = ${targetId} AND user_id = ${userId} AND emoji = ${e} RETURNING id`;
  if (!del.length) await sql`INSERT INTO event_reactions (event_id, target_type, target_id, user_id, author, emoji) VALUES (${eventId}, ${type}, ${targetId}, ${userId}, ${clean(author, 60)}, ${e}) ON CONFLICT DO NOTHING`;
  return !del.length;
}

export async function setLastCalendar(userId: number, calId: number) {
  await sql`UPDATE users SET last_calendar_id = ${calId} WHERE id = ${userId}`;
}

// ---------- 手机通知 ----------
export async function savePushSub(userId: number, endpoint: string, p256dh: string, auth: string) {
  await sql`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (${userId}, ${endpoint}, ${p256dh}, ${auth})
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`;
}
export async function deletePushSub(userId: number, endpoint: string) {
  await sql`DELETE FROM push_subscriptions WHERE user_id = ${userId} AND endpoint = ${endpoint}`;
}
export async function deletePushSubById(id: number) { await sql`DELETE FROM push_subscriptions WHERE id = ${id}`; }
export async function touchPushSub(id: number) { await sql`UPDATE push_subscriptions SET last_used_at = now() WHERE id = ${id}`; }
/** 日历里每个成员的每台手机 */
export async function pushSubsForCalendar(calendarId: number) {
  return sql`SELECT s.id, s.endpoint, s.p256dh, s.auth, s.user_id, u.lang FROM push_subscriptions s
    JOIN users u ON u.id = s.user_id AND u.removed_at IS NULL
    JOIN calendar_members cm ON cm.user_id = s.user_id AND cm.calendar_id = ${calendarId}`;
}
/** 开始时间在这段时间内、还没删掉、有提醒的活动 */
export async function eventsForReminders(from: string, to: string) {
  return (await sql`SELECT id, title, start, "end", all_day, remind, reminders, location, calendar_id, time_zone FROM events
    WHERE deleted_at IS NULL AND calendar_id IS NOT NULL AND start >= ${from} AND start < ${to}
      AND (remind OR (reminders IS NOT NULL AND jsonb_array_length(reminders) > 0))`).map((r: any) => ({ ...r, start: iso(r.start), end: r.end ? iso(r.end) : null }));
}
/** 记下「这个提醒送过了」；送过的回传 false */
export async function markReminderSent(eventId: number, minutes: number, start: string) {
  return (await sql`INSERT INTO push_sent (event_id, minutes, start) VALUES (${eventId}, ${minutes}, ${start}) ON CONFLICT DO NOTHING RETURNING event_id`).length > 0;
}

// ---------- 成员 ----------
const MEMBER_COLORS = ["#e8a33d", "#e07a5f", "#3d85c6", "#b565a7", "#e0a100", "#2a9d8f", "#d1495b", "#6c757d"];
export async function listMembers(calendarId?: number) {
  if (calendarId) {
    for (const r of await sql`SELECT id FROM members WHERE calendar_id = ${calendarId} AND (emoji IS NULL OR emoji = '') ORDER BY id`)
      await sql`UPDATE members SET emoji = ${await pickEmoji()} WHERE id = ${r.id}`;
    return (await sql`SELECT * FROM members WHERE calendar_id = ${calendarId} ORDER BY id`).map(outRow);
  }
  // 以前建立、还没有 emoji 的人 → 补一个
  for (const r of await sql`SELECT id FROM members WHERE emoji IS NULL OR emoji = '' ORDER BY id`)
    await sql`UPDATE members SET emoji = ${await pickEmoji()} WHERE id = ${r.id}`;
  return (await sql`SELECT * FROM members ORDER BY id`).map(outRow);
}
export async function getMember(id: number) {
  return outRow((await sql`SELECT * FROM members WHERE id = ${id}`)[0]) ?? null;
}
// 每个人默认一个可爱 / 搞笑的 emoji（和网页上的选单一样），先用还没人用的
export const MEMBER_EMOJIS = ["🐱", "🐶", "🐼", "🐨", "🐰", "🦊", "🐻", "🐷", "🐸", "🐵", "🙈", "🐥", "🐧", "🦄", "🦖", "🐙", "🐳", "🦋", "🐝", "🐞",
  "🌸", "🌈", "⭐", "🍓", "🍑", "🍩", "🧁", "🍦", "🎀", "🎈", "👻", "🤡", "💩", "🤪", "😜", "😎", "🥳", "🤠", "🤓", "😴", "🤖", "👽", "👑", "💖"];
async function pickEmoji() {
  const used = new Set((await sql`SELECT emoji FROM members WHERE emoji IS NOT NULL`).map((r: any) => r.emoji));
  const free = MEMBER_EMOJIS.filter((e) => !used.has(e));
  const pool = free.length ? free : MEMBER_EMOJIS;
  return pool[Math.floor(Math.random() * pool.length)];
}
export async function createMember(m: any, calendarId?: number | null) {
  const name = clean(m.name, 40);
  if (!name) throw new Error("请填写名字");
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM members`;
  const [r] = await sql`INSERT INTO members (name, color, emoji, calendar_id) VALUES (${name}, ${m.color || MEMBER_COLORS[n % MEMBER_COLORS.length]}, ${clean(m.emoji, 16) || (await pickEmoji())}, ${calendarId ?? null}) RETURNING id`;
  return getMember(r.id);
}
export async function updateMember(id: number, m: any) {
  const old = await getMember(id);
  if (!old) return null;
  const name = m.name !== undefined ? clean(m.name, 40) : old.name;
  if (!name) throw new Error("请填写名字");
  const emoji = (m.emoji !== undefined ? clean(m.emoji, 16) : old.emoji) || old.emoji || (await pickEmoji());
  await sql`UPDATE members SET name = ${name}, color = ${m.color || old.color}, emoji = ${emoji} WHERE id = ${id}`;
  return getMember(id);
}
export async function deleteMember(id: number) {
  return (await sql`DELETE FROM members WHERE id = ${id} RETURNING id`).length > 0;
}

// ---------- 照片 ----------
/** 照片空间用了多少（bytes） */
export async function photoBytes(calendarId: number | null = null) {
  const [r] = calendarId
    ? await sql`SELECT COALESCE(SUM(p.size), 0)::bigint AS n, COUNT(*)::int AS c FROM photos p JOIN events e ON e.id = p.event_id WHERE e.calendar_id = ${calendarId}`
    : await sql`SELECT COALESCE(SUM(size), 0)::bigint AS n, COUNT(*)::int AS c FROM photos`;
  // 附加文件也算在同一个空间里
  const [f] = calendarId
    ? await sql`SELECT COALESCE(SUM(f.size), 0)::bigint AS n FROM event_files f JOIN events e ON e.id = f.event_id WHERE e.calendar_id = ${calendarId}`
    : await sql`SELECT COALESCE(SUM(size), 0)::bigint AS n FROM event_files`;
  return { bytes: Number(r.n) + Number(f.n), count: r.c };
}
export async function addPhoto(p: { event_id?: number | null; blob_key: string; mime: string; caption?: string | null; author?: string | null; size?: number | null }) {
  const [r] = await sql`INSERT INTO photos (event_id, blob_key, mime, caption, author, size)
    VALUES (${p.event_id ?? null}, ${p.blob_key}, ${p.mime}, ${clean(p.caption, 500)}, ${clean(p.author, 60)}, ${p.size ?? null}) RETURNING *`;
  return outRow(r);
}
export async function getPhoto(id: number) {
  return outRow((await sql`SELECT * FROM photos WHERE id = ${id}`)[0]) ?? null;
}
export async function attachPhoto(id: number, eventId: number, caption?: string | null) {
  await sql`UPDATE photos SET event_id = ${eventId}, caption = COALESCE(${clean(caption, 500)}, caption) WHERE id = ${id}`;
}
export async function deletePhoto(id: number) {
  await sql`DELETE FROM event_reactions WHERE target_type = 'photo' AND target_id = ${id}`;
  return (await sql`DELETE FROM photos WHERE id = ${id} RETURNING id`).length > 0;
}

// ---------- 留言 / 评论 ----------
export async function listComments({ event_id, photo_id }: { event_id?: number; photo_id?: number }) {
  const rows = photo_id
    ? await sql`SELECT * FROM comments WHERE photo_id = ${photo_id} ORDER BY id`
    : await sql`SELECT * FROM comments WHERE event_id = ${event_id} AND photo_id IS NULL ORDER BY id`;
  return rows.map(outRow);
}
export async function addComment({ event_id, photo_id, author, body }: any) {
  const text = clean(body, 5000);
  if (!text) throw new Error("内容不能为空");
  if (photo_id) {
    const p = await getPhoto(photo_id);
    if (!p) throw new Error("找不到照片");
    event_id = p.event_id;
  }
  const [r] = await sql`INSERT INTO comments (event_id, photo_id, author, body)
    VALUES (${event_id ?? null}, ${photo_id ?? null}, ${clean(author, 60)}, ${text}) RETURNING *`;
  return outRow(r);
}
export async function getComment(id: number) {
  return outRow((await sql`SELECT * FROM comments WHERE id = ${id}`)[0]) ?? null;
}
export async function deleteComment(id: number) {
  await sql`DELETE FROM event_reactions WHERE target_type = 'comment' AND target_id = ${id}`;
  return (await sql`DELETE FROM comments WHERE id = ${id} RETURNING id`).length > 0;
}

// ---------- 设置（key-value，只有服务器端读得到） ----------
export async function getKv(key: string) {
  return (await q(`SELECT value FROM kv WHERE key = $1`, [key]))[0]?.value ?? null;
}
export async function setKv(key: string, value: any) {
  await q(`INSERT INTO kv (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
}




// ---------- 日历（每个帐号自己的 + 一起编辑的） ----------
export async function listMyCalendars(userId: number) {
  return sql`SELECT c.id, c.name, c.color, c.owner_id, c.label_names, c.event_templates, c.labels, c.timezone, cm.role, cm.is_admin,
      (SELECT COUNT(*) FROM calendar_members x WHERE x.calendar_id = c.id)::int AS member_count
    FROM calendar_members cm JOIN calendars c ON c.id = cm.calendar_id
    WHERE cm.user_id = ${userId} ORDER BY (cm.role = 'owner') DESC, c.id`;
}
/** 备份用：执行固定的查询（不接受外面的输入） */
// ---------- 每周备份（存在网站里） ----------
export async function saveBackupRow(stamp: string, csv: string, json: string, counts: any, calendarId: number) {
  await sql`INSERT INTO saved_backups (stamp, csv, json, counts, calendar_id) VALUES (${stamp}, ${csv}, ${json}, ${JSON.stringify(counts)}::jsonb, ${calendarId})`;
}
export async function trimBackups(keep: number, calendarId: number) {
  await sql`DELETE FROM saved_backups WHERE (calendar_id = ${calendarId} AND id NOT IN (SELECT id FROM saved_backups WHERE calendar_id = ${calendarId} ORDER BY created_at DESC LIMIT ${keep})) OR calendar_id IS NULL`;
}
export async function listBackups(calendarId: number) {
  return sql`SELECT id, created_at, stamp, counts FROM saved_backups WHERE calendar_id = ${calendarId} ORDER BY created_at DESC`;
}
export async function getBackup(id: number, calendarId: number) {
  const [r] = await sql`SELECT stamp, csv, json FROM saved_backups WHERE id = ${id} AND calendar_id = ${calendarId}`;
  return r || null;
}
export async function rawQuery(text: string) {
  return (await q(text)).map((r: any) => {
    for (const k of Object.keys(r)) if (r[k] instanceof Date) r[k] = r[k].toISOString();
    return r;
  });
}
export async function getCalendar(id: number) {
  return (await sql`SELECT id, name, labels, label_names, event_templates FROM calendars WHERE id = ${id}`)[0] ?? null;
}
export async function listAllCalendars() {
  return sql`SELECT id, name, labels, label_names FROM calendars ORDER BY id`;
}
/** HTTP 错误（交易里用：回滚后路由照这个状态回覆） */
export class DbHttpError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
/** 锁住几个帐号（一句、id 由小到大）。全部 PR3 交易都用这个顺序：帐号 → 日历 → 其他资料 */
export async function lockUsers(ids: number[], mode: "SHARE" | "NO KEY UPDATE" | "UPDATE") {
  const uniq = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))].sort((a, b) => a - b);
  if (!uniq.length) return [];
  return q(`SELECT id, link_owner, onboarded, removed_at FROM users WHERE id = ANY($1::int[]) ORDER BY id FOR ${mode}`, [uniq]);
}
/** 锁住日历（不挡住新增成员时外键要的 KEY SHARE） */
export async function lockCalendar(id: number) {
  return (await sql`SELECT id, owner_id FROM calendars WHERE id = ${id} FOR NO KEY UPDATE`)[0] ?? null;
}
/** 这个日历里某个人现在的身份（锁住这一行）；不在 → null */
export async function lockMember(calendarId: number, userId: number) {
  return (await sql`SELECT user_id, role, (is_admin OR role = 'owner') AS admin FROM calendar_members WHERE calendar_id = ${calendarId} AND user_id = ${userId} FOR UPDATE`)[0] ?? null;
}
/**
 * 建立日历：帐号检查、日历、创建者成员、「成员」名字、动态 → 一起成功或一起失败。
 * 帐号用 FOR SHARE 锁住 → 「注册到一半就退出」要等这里做完，不会删掉帐号却留下日历。
 */
export async function createCalendar(name: string, ownerId: number, color: string | null = null, memberName: string | null = null) {
  const col = color && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  return tx(async () => {
    const [u] = await lockUsers([ownerId], "SHARE");
    if (!u || u.removed_at) throw new DbHttpError(409, "帐号已经不在");
    const [c] = await sql`INSERT INTO calendars (name, owner_id, color) VALUES (${clean(name, 60) || "My calendar"}, ${ownerId}, ${col}) RETURNING id`;
    await sql`INSERT INTO calendar_members (calendar_id, user_id, role) VALUES (${c.id}, ${ownerId}, 'owner')`;
    if (memberName) await ensureMember(memberName, c.id);
    await logActivity(c.id, ownerId, "calendar_created", null, null);
    return c.id as number;
  });
}
export async function renameCalendar(id: number, name: string) {
  const n = clean(name, 60);
  if (!n) throw new Error("请填写日历名称");
  await sql`UPDATE calendars SET name = ${n} WHERE id = ${id}`;
}
// ---------- Dashboard ----------
export async function setCalendarTemplates(id: number, list: any[]) {
  await sql`UPDATE calendars SET event_templates = ${JSON.stringify(list)}::jsonb WHERE id = ${id}`;
}
export async function setCalendarLabels(id: number, list: any[]) {
  await sql`UPDATE calendars SET labels = ${JSON.stringify(list)}::jsonb WHERE id = ${id}`;
}
/** 存模板、勾选、自订标签、负责人（只改有给的栏位） */
export async function setEventExtra(id: number, f: { extra?: any; template_id?: string | null; brand?: string | null; soft?: string | null; sales_type?: string | null; label_id?: string | null; created_by_id?: number | null; person_id?: number | null }) {
  const [old] = await sql`SELECT template_id, brand, soft, sales_type, label_id, created_by_id, person_id, extra FROM events WHERE id = ${id}`;
  if (!old) return;
  const v = (k: string) => (k in f ? (f as any)[k] : old[k]);
  const ex = v("extra");
  await sql`UPDATE events SET template_id = ${v("template_id")}, brand = ${v("brand")}, soft = ${v("soft")}, sales_type = ${v("sales_type")},
    label_id = ${v("label_id")}, created_by_id = ${v("created_by_id")}, person_id = ${v("person_id")}, extra = ${ex == null ? null : JSON.stringify(ex)}::jsonb WHERE id = ${id}`;
}
/** 管理员在 Dashboard 排除 / 加回这个活动（只影响分析） */
export async function setDashExcluded(id: number, excluded: boolean) {
  await sql`UPDATE events SET dash_excluded = ${excluded} WHERE id = ${id}`;
}
/** Dashboard 要的行程（从 fromDate 开始；date = 当地日期；负责人 = 建立的帐号现在的名字） */
export async function dashEvents(calendarId: number, fromDate: string, tz: string) {
  // 负责人 = 活动上选的 Person in charge（没有选 → 空的，Dashboard 显示 No Person In Charge）
  return q(`SELECT e.id, to_char(e.start AT TIME ZONE $3, 'YYYY-MM-DD') AS date, e.title, e.template_id, e.brand, e.soft, e.sales_type,
      u.name AS person, e.dash_excluded AS excluded
    FROM events e LEFT JOIN users u ON u.id = e.person_id
    WHERE e.calendar_id = $1 AND e.deleted_at IS NULL AND e.start >= ($2::date::timestamp AT TIME ZONE $3)
    ORDER BY e.start`, [calendarId, fromDate, tz]);
}
export async function dashManual(calendarId: number) {
  return sql`SELECT month, person, email, brand, non_all_soft, all_soft, visit, vc FROM dash_manual WHERE calendar_id = ${calendarId} ORDER BY month, person`;
}
export async function dashRates(calendarId: number) {
  return q(`SELECT brand, cat, to_char(from_date, 'YYYY-MM-DD') AS from_date, list, custom FROM dash_rates WHERE calendar_id = $1 ORDER BY from_date`, [calendarId]);
}
export async function saveDashRate(calendarId: number, r: { brand: string; cat: string; from: string; list: number | null; custom: number | null }, who: string | null) {
  await sql`INSERT INTO dash_rates (calendar_id, brand, cat, from_date, list, custom, updated_by) VALUES (${calendarId}, ${r.brand}, ${r.cat}, ${r.from}, ${r.list}, ${r.custom}, ${who})
    ON CONFLICT (calendar_id, brand, cat, from_date) DO UPDATE SET list = EXCLUDED.list, custom = EXCLUDED.custom, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
}
export async function deleteDashRate(calendarId: number, brand: string, cat: string, from: string) {
  return (await sql`DELETE FROM dash_rates WHERE calendar_id = ${calendarId} AND brand = ${brand} AND cat = ${cat} AND from_date = ${from} RETURNING from_date`).length > 0;
}

export async function listCalendarPeople(id: number) {
  return sql`SELECT u.id, u.name, u.email, u.emoji, u.color, u.avatar_v, u.birth_month, u.birth_day, cm.role, (cm.is_admin OR cm.role = 'owner') AS admin, cm.created_at AS joined_at FROM calendar_members cm JOIN users u ON u.id = cm.user_id
    WHERE cm.calendar_id = ${id} ORDER BY (cm.role = 'owner') DESC, u.name`;
}
/** 这个日历的管理员（创建者一定算） */
export async function setCalendarAdmin(id: number, userId: number, on: boolean) {
  return (await sql`UPDATE calendar_members SET is_admin = ${on} WHERE calendar_id = ${id} AND user_id = ${userId} RETURNING user_id`).length > 0;
}
export async function setCalendarTz(id: number, tz: string) {
  await sql`UPDATE calendars SET timezone = ${tz} WHERE id = ${id}`;
}
export async function calendarTz(id: number | null) {
  if (!id) return null;
  return ((await sql`SELECT timezone FROM calendars WHERE id = ${id}`)[0]?.timezone as string) || null;
}
export async function calendarOwnerEmails() {
  return (await sql`SELECT DISTINCT u.email FROM calendars c JOIN users u ON u.id = c.owner_id WHERE u.removed_at IS NULL AND u.email LIKE '%@%'`).map((r: any) => String(r.email));
}
export async function calendarOwnerIds() {
  return (await sql`SELECT DISTINCT c.owner_id FROM calendars c JOIN users u ON u.id = c.owner_id WHERE u.removed_at IS NULL`).map((r: any) => r.owner_id as number);
}
const MEMBER_CHANGED = "成员已经变了，请重新整理";
/**
 * 成员的修改（改权限、移除、离开、管理员、批准申请）：锁住日历 → 锁住相关成员 → 在锁里重新检查权限 → 写入（一定要改到 1 行）→ 动态。
 * 和「交出创建者」同一把日历锁，所以不会把创建者交给刚被移除的人。
 */
export async function changeMember(calendarId: number, byId: number, targetId: number,
  kind: "role" | "remove" | "admin_on" | "admin_off" | "approve", opts: { role?: string; requestId?: number } = {}) {
  return tx(async () => {
    if (!(await lockCalendar(calendarId))) throw new DbHttpError(404, "找不到");
    const ids = [...new Set([byId, targetId])].sort((a, b) => a - b);
    const rows = new Map<number, any>();
    for (const uid of ids) rows.set(uid, await lockMember(calendarId, uid));
    const by = rows.get(byId), t = rows.get(targetId);
    if (!by) throw new DbHttpError(403, "你已经不在这个日历");
    const self = byId === targetId;
    if (kind === "remove") {
      if (!t) throw new DbHttpError(409, MEMBER_CHANGED, "member_changed");
      if (t.role === "owner") throw new DbHttpError(409, self ? "日历创建者不能离开，请先交给别人" : "不能移除日历创建者", "member_changed");
      if (!self) {
        if (!by.admin) throw new DbHttpError(403, "只有管理员或日历创建者可以移除");
        if (t.admin && by.role !== "owner") throw new DbHttpError(403, "只有日历创建者可以移除管理员");
      }
      const n = await sql`DELETE FROM calendar_members WHERE calendar_id = ${calendarId} AND user_id = ${targetId} AND role <> 'owner' RETURNING user_id`;
      if (n.length !== 1) throw new DbHttpError(409, MEMBER_CHANGED, "member_changed");
      return { name: (await sql`SELECT name FROM users WHERE id = ${targetId}`)[0]?.name || "" };
    }
    if (by.role !== "owner") throw new DbHttpError(403, "只有日历创建者可以设定");
    if (kind === "approve") {
      const d = (await sql`UPDATE admin_requests SET status = 'approved', decided_by = ${byId}, decided_at = NOW()
        WHERE id = ${opts.requestId} AND calendar_id = ${calendarId} AND status = 'pending' AND user_id = ${targetId} RETURNING user_id`)[0];
      if (!d) throw new DbHttpError(404, "找不到");
    }
    if (!t || t.role === "owner") throw new DbHttpError(409, MEMBER_CHANGED, "member_changed");
    const n = kind === "role"
      ? await sql`UPDATE calendar_members SET role = ${opts.role} WHERE calendar_id = ${calendarId} AND user_id = ${targetId} AND role <> 'owner' RETURNING user_id`
      : await sql`UPDATE calendar_members SET is_admin = ${kind !== "admin_off"} WHERE calendar_id = ${calendarId} AND user_id = ${targetId} AND role <> 'owner' RETURNING user_id`;
    if (n.length !== 1) throw new DbHttpError(409, MEMBER_CHANGED, "member_changed");
    const name = (await sql`SELECT name FROM users WHERE id = ${targetId}`)[0]?.name || "";
    if (kind === "admin_on" || kind === "approve") await logActivity(calendarId, byId, "admin_added", name, null);
    if (kind === "admin_off") await logActivity(calendarId, byId, "admin_removed", name, null);
    return { name };
  });
}
export async function setCalendarRole(id: number, userId: number, role: string) {
  return (await sql`UPDATE calendar_members SET role = ${role} WHERE calendar_id = ${id} AND user_id = ${userId} AND role <> 'owner' RETURNING user_id`).length > 0;
}
export async function removeCalendarMember(id: number, userId: number) {
  return (await sql`DELETE FROM calendar_members WHERE calendar_id = ${id} AND user_id = ${userId} AND role <> 'owner' RETURNING user_id`).length > 0;
}
export async function createInvite(calendarId: number, role: string, by: number, token: string, email: string) {
  // 3 天有效；只给这个 Gmail 用（同一个 Gmail 之前还没用的邀请先作废）
  await sql`UPDATE calendar_invites SET revoked = TRUE WHERE calendar_id = ${calendarId} AND lower(email) = lower(${email}) AND used_at IS NULL`;
  await sql`INSERT INTO calendar_invites (token, calendar_id, role, created_by, expires_at, email) VALUES (${token}, ${calendarId}, ${role}, ${by}, NOW() + interval '3 days', ${email})`;
}
export async function getInvite(token: string) {
  return (await sql`SELECT i.*, c.name AS calendar_name FROM calendar_invites i JOIN calendars c ON c.id = i.calendar_id
    WHERE i.token = ${token} AND NOT i.revoked AND i.used_at IS NULL AND i.expires_at > NOW()`)[0] ?? null;
}
/** 等待加入：还没用、没过期、没取消的邀请 */
export async function listInvites(calendarId: number) {
  return (await sql`SELECT i.token, i.email, i.role, i.created_by, i.expires_at, COALESCE(u.name, ${UNKNOWN_USER}) AS by_name FROM calendar_invites i
    LEFT JOIN users u ON u.id = i.created_by
    WHERE i.calendar_id = ${calendarId} AND NOT i.revoked AND i.used_at IS NULL AND i.expires_at > NOW() AND i.email IS NOT NULL ORDER BY i.created_at DESC`).map(outRow);
}
export async function getInviteRow(calendarId: number, token: string) {
  return (await sql`SELECT * FROM calendar_invites WHERE calendar_id = ${calendarId} AND token = ${token}`)[0] ?? null;
}
export async function cancelInvite(calendarId: number, token: string) {
  return (await sql`UPDATE calendar_invites SET revoked = TRUE WHERE calendar_id = ${calendarId} AND token = ${token} AND used_at IS NULL RETURNING token`).length > 0;
}
export async function markInviteUsed(token: string, userId: number) {
  await sql`UPDATE calendar_invites SET used_by = ${userId}, used_at = NOW() WHERE token = ${token}`;
}
export async function revokeInvites(calendarId: number) {
  await sql`UPDATE calendar_invites SET revoked = TRUE WHERE calendar_id = ${calendarId}`;
}
/** 用邀请加入：帐号检查、邀请（还有效）、成员、「成员」名字、动态 → 同一个交易。回 { already } */
export async function joinWithInvite(token: string, userId: number, memberName: string) {
  return tx(async () => {
    const [u] = await lockUsers([userId], "SHARE");
    if (!u || u.removed_at) throw new DbHttpError(409, "帐号已经不在");
    const inv: any = (await sql`SELECT calendar_id, role FROM calendar_invites WHERE token = ${token} AND NOT revoked AND used_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) FOR UPDATE`)[0];
    if (!inv) throw new DbHttpError(404, "邀请连结无效或已经失效");
    if (!(await lockCalendar(inv.calendar_id))) throw new DbHttpError(404, "邀请连结无效或已经失效");
    const already = !!(await lockMember(inv.calendar_id, userId));
    await sql`UPDATE calendar_invites SET used_by = ${userId}, used_at = NOW() WHERE token = ${token}`;
    await joinCalendar(inv.calendar_id, userId, inv.role);
    await ensureMember(memberName, inv.calendar_id);
    if (!already) await logActivity(inv.calendar_id, userId, "joined", null, null);
    return { already };
  });
}
export async function joinCalendar(calendarId: number, userId: number, role: string) {
  // 已经是成员：保留比较高的权限
  await sql`INSERT INTO calendar_members (calendar_id, user_id, role) VALUES (${calendarId}, ${userId}, ${role})
    ON CONFLICT (calendar_id, user_id) DO UPDATE SET role = CASE WHEN calendar_members.role IN ('owner','editor') THEN calendar_members.role ELSE EXCLUDED.role END`;
}
export async function setGoogleAppCalendar(userId: number, calendarId: number) {
  await sql`UPDATE google_links SET app_calendar_id = ${calendarId} WHERE user_id = ${userId}`;
}

// ---------- 忘记密码验证码 ----------
const RESET_SEND_EMAIL = 5, RESET_SEND_IP = 20, RESET_TRY_EMAIL = 25, RESET_TRY_IP = 60; // 每小时
/** 要寄验证码：先记一笔再数（同时很多个请求也挡得住）；被挡的不算，才不会一直锁下去 */
export async function takeResetSend(email: string, ip: string): Promise<"ok" | "wait" | "limit"> {
  await sql`DELETE FROM reset_attempts WHERE at < NOW() - INTERVAL '1 day'`; // 只留一天
  const [me] = await sql`INSERT INTO reset_attempts (kind, email, ip) VALUES ('send', ${email}, ${ip}) RETURNING id`;
  const [n] = await sql`SELECT COUNT(*) FILTER (WHERE email = ${email})::int AS by_email, COUNT(*) FILTER (WHERE ip = ${ip} AND ip <> '')::int AS by_ip,
      COUNT(*) FILTER (WHERE email = ${email} AND id <> ${me.id} AND at > NOW() - INTERVAL '20 seconds')::int AS recent
    FROM reset_attempts WHERE kind = 'send' AND id <= ${me.id} AND at > NOW() - INTERVAL '1 hour' AND (email = ${email} OR ip = ${ip})`;
  const res = Number(n.by_email) > RESET_SEND_EMAIL || Number(n.by_ip) > RESET_SEND_IP ? "limit" : Number(n.recent) ? "wait" : "ok";
  if (res !== "ok") await sql`DELETE FROM reset_attempts WHERE id = ${me.id}`;
  return res;
}
/** 试验证码：同一个 Email / IP 每小时的上限 */
export async function takeResetTry(email: string, ip: string): Promise<boolean> {
  const [me] = await sql`INSERT INTO reset_attempts (kind, email, ip) VALUES ('try', ${email}, ${ip}) RETURNING id`;
  const [n] = await sql`SELECT COUNT(*) FILTER (WHERE email = ${email})::int AS by_email, COUNT(*) FILTER (WHERE ip = ${ip} AND ip <> '')::int AS by_ip
    FROM reset_attempts WHERE kind = 'try' AND id <= ${me.id} AND at > NOW() - INTERVAL '1 hour' AND (email = ${email} OR ip = ${ip})`;
  if (Number(n.by_email) <= RESET_TRY_EMAIL && Number(n.by_ip) <= RESET_TRY_IP) return true;
  await sql`DELETE FROM reset_attempts WHERE id = ${me.id}`;
  return false;
}
/** 用掉一次机会（最多 5 次、没过期）；没有机会了 → null */
export async function claimResetAttempt(email: string) {
  return (await sql`UPDATE password_resets SET attempts = attempts + 1 WHERE email = ${email} AND attempts < 5 AND expires_at > NOW() RETURNING *`)[0] ?? null;
}
// ---------- 登出的登录钥匙 ----------
/** 登录不会过期，所以这里的记录不能清掉（清掉的话，登出过的钥匙又能用） */
export async function revokeToken(hash: string) {
  await sql`INSERT INTO revoked_tokens (token_hash) VALUES (${hash}) ON CONFLICT DO NOTHING`;
}
export async function isTokenRevoked(hash: string): Promise<boolean> {
  return (await sql`SELECT 1 AS x FROM revoked_tokens WHERE token_hash = ${hash}`).length > 0;
}
export async function saveReset(email: string, codeHash: string) {
  await sql`INSERT INTO password_resets (email, code_hash, expires_at, attempts, sent_at) VALUES (${email}, ${codeHash}, now() + interval '5 minutes', 0, now())
    ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = now()`;
}
export async function deleteReset(email: string) {
  await sql`DELETE FROM password_resets WHERE email = ${email}`;
}

// ---------- 第 2 版：个人资料、生日、申请管理员、通知、最新动态 ----------
export const UNKNOWN_USER = "未知用户";
export async function setProfile(id: number, p: { name?: string; emoji?: string | null; color?: string | null; birth_month?: number | null; birth_day?: number | null; timezone?: string | null; onboarded?: boolean }) {
  const [old] = await sql`SELECT name, emoji, color, birth_month, birth_day, timezone, onboarded FROM users WHERE id = ${id}`;
  if (!old) return null;
  const v = (k: string) => (k in p && (p as any)[k] !== undefined ? (p as any)[k] : old[k]);
  await sql`UPDATE users SET name = ${v("name")}, emoji = ${v("emoji")}, color = ${v("color")}, birth_month = ${v("birth_month")}, birth_day = ${v("birth_day")},
    timezone = ${v("timezone")}, onboarded = ${v("onboarded")} WHERE id = ${id}`;
  return getUser(id);
}
// ---- 注册到一半就退出：帐号不算数（还没完成第一次设定、没有加入任何日历） ----
/**
 * 删掉没完成注册的帐号。先锁住帐号（FOR UPDATE）→ 正在建立 / 加入日历的要先做完；再重新看有没有日历。
 * 回 { deleted, reason }：gone / removed（管理员移除的，资料要保留，绝不删）/ onboarded / has_calendar
 */
export async function cancelSignupTx(id: number): Promise<{ deleted: boolean; reason: string }> {
  return tx(async () => {
    const [u] = await lockUsers([id], "UPDATE");
    if (!u) return { deleted: false, reason: "gone" };
    if (u.removed_at) return { deleted: false, reason: "removed" };
    if (u.onboarded) return { deleted: false, reason: "onboarded" };
    if ((await sql`SELECT 1 FROM calendar_members WHERE user_id = ${id} LIMIT 1`).length) return { deleted: false, reason: "has_calendar" };
    if (!(await sql`DELETE FROM users WHERE id = ${id} RETURNING id`).length) return { deleted: false, reason: "unknown" }; // 没删到（例如资料库挡住）
    return { deleted: true, reason: "deleted" };
  });
}
export async function cancelSignup(id: number) {
  return (await cancelSignupTx(id)).deleted;
}
/** 注册后超过 1 小时还没完成设定的帐号（例如手机没电、网页没正常关掉） → 删掉（Gmail 空出来，可以重新注册） */
export async function dropUnfinishedSignups() {
  const ids = (await sql`SELECT id FROM users u WHERE NOT u.onboarded AND u.removed_at IS NULL AND u.created_at < NOW() - INTERVAL '1 hour'
    AND NOT EXISTS (SELECT 1 FROM calendar_members WHERE user_id = u.id) ORDER BY id LIMIT 50`).map((r: any) => Number(r.id));
  let deleted = 0, skipped = 0, failed = 0;
  for (const id of ids) {
    try {
      // 每个帐号自己一个交易；正在建立 / 加入日历（锁住了）→ 这次跳过
      const done = await tx(async () => {
        const [u] = await sql`SELECT onboarded, removed_at, created_at < NOW() - INTERVAL '1 hour' AS old FROM users WHERE id = ${id} FOR UPDATE SKIP LOCKED`;
        if (!u || u.onboarded || u.removed_at || !u.old) return false;
        if ((await sql`SELECT 1 FROM calendar_members WHERE user_id = ${id} LIMIT 1`).length) return false;
        return (await sql`DELETE FROM users WHERE id = ${id} RETURNING id`).length > 0;
      });
      if (done) deleted++; else skipped++;
    } catch (e) { failed++; console.error(`[没完成的注册] id=${id}`, e); }
  }
  if (failed) console.error(`[没完成的注册] deleted=${deleted} skipped=${skipped} failed=${failed}`);
  return deleted;
}
// ---- 导览：看过哪一页的（photo / sales / rates） ----
export async function addTourSeen(id: number, page: string) {
  await sql`UPDATE users SET tours_seen = array_append(tours_seen, ${page}) WHERE id = ${id} AND NOT (${page} = ANY(tours_seen))`;
  return getUser(id);
}
// ---- 每个日历只有一个 Google 连结：谁连了、哪个 Gmail ----
// owner_id = 真正连接的人（同步帐号 → 它的主人）
export async function calendarSyncLink(calendarId: number) {
  return (await sql`SELECT gl.user_id, gl.gmail, COALESCE(o.id, u.id) AS owner_id, COALESCE(o.name, u.name, ${UNKNOWN_USER}) AS name FROM google_links gl
    LEFT JOIN users u ON u.id = gl.user_id LEFT JOIN users o ON o.id = u.link_owner
    WHERE gl.app_calendar_id = ${calendarId} ORDER BY gl.user_id LIMIT 1`)[0] ?? null;
}
export async function gmailLinkedBy(gmail: string, exceptUser: number) {
  return (await sql`SELECT gl.user_id, gl.app_calendar_id, COALESCE(o.name, u.name, ${UNKNOWN_USER}) AS name FROM google_links gl
    LEFT JOIN users u ON u.id = gl.user_id LEFT JOIN users o ON o.id = u.link_owner
    WHERE lower(gl.gmail) = lower(${gmail}) AND gl.user_id <> ${exceptUser} LIMIT 1`)[0] ?? null;
}
// ---- 每个日历自己的 Google 连接 ----
/** 这个人在这个日历的连接放在哪个 user_id（自己，或自己的同步帐号）；没有 → null */
export async function linkUserFor(userId: number, calendarId: number) {
  const [r] = await sql`SELECT gl.user_id FROM google_links gl JOIN users u ON u.id = gl.user_id
    WHERE gl.app_calendar_id = ${calendarId} AND (gl.user_id = ${userId} OR u.link_owner = ${userId}) LIMIT 1`;
  return r ? Number(r.user_id) : null;
}
/** 要连接新日历时用哪个 user_id：自己还没连 → 自己；自己已经连了别的日历 → 这个日历专用的同步帐号 */
export async function linkUserForNew(userId: number, calendarId: number) {
  const have = await linkUserFor(userId, calendarId);
  if (have) return have;
  const own: any = (await sql`SELECT app_calendar_id FROM google_links WHERE user_id = ${userId}`)[0];
  if (!own || own.app_calendar_id == null || own.app_calendar_id === calendarId) return userId;
  return ensureLinkUser(userId, calendarId);
}
async function ensureLinkUser(ownerId: number, calendarId: number) {
  const email = `link-${ownerId}-${calendarId}@sync.invalid`;
  // 交易里（交出创建者）：已经有这个同步帐号 → 已经在一开始锁住了；新建的别人看不到，不会乱了锁的顺序
  const [u] = await sql`INSERT INTO users (email, name, password_hash, lang, onboarded, link_owner)
    SELECT ${email}, o.name, '!', o.lang, TRUE, o.id FROM users o WHERE o.id = ${ownerId}
    ON CONFLICT (email) DO UPDATE SET link_owner = EXCLUDED.link_owner RETURNING id`;
  return Number(u.id);
}
/**
 * 把日历的「创建者」交给另一个成员：对方变成 owner，原本的人变成 editor（管理员身份另外保留）。
 * 原本的人如果有这个日历的 Google 同步，也一起交给对方（同一个 Gmail 继续同步，不用重新连接、不会重复）。
 */
export async function transferCalendar(calendarId: number, fromId: number, toId: number): Promise<number | null> {
  // 先（不锁）看会用到哪些帐号 → 一次锁住（id 由小到大）→ 再看一次；变了 → 重来一次，还是变 → 409
  const destMail = `link-${toId}-${calendarId}@sync.invalid`;
  const need = async () => {
    const src = await linkUserFor(fromId, calendarId);
    const ex = (await sql`SELECT id FROM users WHERE email = ${destMail}`)[0];
    return { src, ex: ex ? Number(ex.id) : null };
  };
  for (let round = 0; ; round++) {
    const r = await tx(async () => {
      const before = await need();
      await lockUsers([fromId, toId, before.src ?? 0, before.ex ?? 0], "NO KEY UPDATE");
      const after = await need();
      if (after.src !== before.src || after.ex !== before.ex) return { retry: true as const };
      if (!(await lockCalendar(calendarId))) throw new DbHttpError(404, "找不到");
      const f = await lockMember(calendarId, fromId), t = await lockMember(calendarId, toId);
      if (!f || f.role !== "owner") throw new DbHttpError(403, "只有日历拥有者可以这样做");
      if (!t || toId === fromId) throw new DbHttpError(409, "请选择这个日历里的另一个人", "member_changed");
      return { moved: await transferLocked(calendarId, fromId, toId, after.src) };
    });
    if (!("retry" in r)) return r.moved;
    if (round >= 1) throw new DbHttpError(409, "请再试一次");
  }
}
async function transferLocked(calendarId: number, fromId: number, toId: number, src: number | null): Promise<number | null> {
  // 先降、再升（一个日历只能有一个创建者：资料库每句都检查）；一定要各改到 1 行
  if ((await sql`UPDATE calendar_members SET role = 'editor', is_admin = TRUE WHERE calendar_id = ${calendarId} AND user_id = ${fromId} AND role = 'owner' RETURNING 1`).length !== 1
    || (await sql`UPDATE calendar_members SET role = 'owner' WHERE calendar_id = ${calendarId} AND user_id = ${toId} RETURNING 1`).length !== 1)
    throw new DbHttpError(409, MEMBER_CHANGED, "member_changed");
  await sql`UPDATE calendars SET owner_id = ${toId} WHERE id = ${calendarId}`;
  const toName = (await sql`SELECT name FROM users WHERE id = ${toId}`)[0]?.name || "";
  await logActivity(calendarId, fromId, "calendar_transferred", toName, null);
  if (!src) return null;
  if (src !== fromId) { await sql`UPDATE users SET link_owner = ${toId} WHERE id = ${src}`; return src; } // 同步帐号：换主人就好
  // 对方自己已经连了别的日历 → 搬到对方这个日历专用的同步帐号
  const own: any = (await sql`SELECT app_calendar_id FROM google_links WHERE user_id = ${toId}`)[0];
  const dest = own && own.app_calendar_id !== calendarId ? await ensureLinkUser(toId, calendarId) : toId;
  {
    const toId = dest;
    // 对方以前留下的对应（没有连结，已经没用）先清掉，再把 Google 连结和所有对应搬过去；推送通知重新开通
    await sql`DELETE FROM event_google WHERE user_id = ${toId}`;
    await sql`DELETE FROM google_calendars WHERE user_id = ${toId}`;
    await sql`DELETE FROM google_twins WHERE user_id = ${toId}`;
    await sql`UPDATE google_links SET user_id = ${toId}, watch_id = NULL, watch_expires = NULL WHERE user_id = ${fromId}`;
    await sql`UPDATE event_google SET user_id = ${toId} WHERE user_id = ${fromId}`;
    await sql`UPDATE google_calendars SET user_id = ${toId}, watch_id = NULL, watch_expires = NULL WHERE user_id = ${fromId}`;
    await sql`UPDATE google_twins SET user_id = ${toId} WHERE user_id = ${fromId}`;
  }
  return dest;
}
// ---- 只读检查：Google 上每一笔活动 vs App（结果写进 sync_audit 表，不改 Google、不改活动） ----
export async function auditSave(rows: any[]) {
  for (const r of rows) await sql`INSERT INTO sync_audit (cal, gid, title, start, "end", all_day, app_event_id, status) VALUES
    (${r.cal}, ${r.gid}, ${r.title}, ${r.start}, ${r.end}, ${r.all_day}, ${r.app_event_id}, ${r.status}) ON CONFLICT (cal, gid) DO UPDATE SET
    title = EXCLUDED.title, start = EXCLUDED.start, "end" = EXCLUDED."end", all_day = EXCLUDED.all_day, app_event_id = EXCLUDED.app_event_id, status = EXCLUDED.status`;
}
// ---- 头像照片 ----
export async function setAvatar(userId: number, data: Uint8Array, mime: string) {
  await sql`INSERT INTO user_avatars (user_id, data, mime, updated_at) VALUES (${userId}, ${data}, ${mime}, NOW())
    ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, mime = EXCLUDED.mime, updated_at = NOW()`;
  await sql`UPDATE users SET avatar_v = COALESCE(avatar_v, 0) + 1 WHERE id = ${userId}`;
  return getUser(userId);
}
export async function clearAvatar(userId: number) {
  await sql`DELETE FROM user_avatars WHERE user_id = ${userId}`;
  await sql`UPDATE users SET avatar_v = NULL WHERE id = ${userId}`;
  return getUser(userId);
}
export async function getAvatar(userId: number) {
  return (await sql`SELECT a.data, a.mime FROM user_avatars a JOIN users u ON u.id = a.user_id WHERE a.user_id = ${userId} AND u.removed_at IS NULL`)[0] ?? null;
}


// ---- 生日：每年一笔全天行程（今年和明年；每天的排程会补上下一年） ----
/** 这个人以后的生日行程（改生日、改名字时先删掉再重建）→ 回传要从 Google 删掉的对应 */
export async function deleteFutureBirthdays(userId: number) {
  const ids = (await sql`SELECT id FROM events WHERE birthday_user_id = ${userId} AND start >= NOW() - interval '1 day'`).map((r: any) => r.id);
  const mappings = ids.length ? await sql`SELECT * FROM event_google WHERE event_id = ANY(${ids}::int[])` : [];
  if (ids.length) await sql`DELETE FROM events WHERE id = ANY(${ids}::int[])`;
  return mappings;
}
/** 补上还没有的生日行程；回传新建立的行程 id（要同步到 Google） */
export async function ensureBirthdays(tz: string, labelFor: (calendarId: number) => { id: string; color: string } | null, userId?: number) {
  const people = await q(`SELECT u.id, u.name, u.birth_month, u.birth_day, cm.calendar_id FROM users u JOIN calendar_members cm ON cm.user_id = u.id
    WHERE u.removed_at IS NULL AND u.birth_month IS NOT NULL AND u.birth_day IS NOT NULL AND ($1::int IS NULL OR u.id = $1)`, [userId ?? null]);
  const year = Number(new Date().toLocaleDateString("en-CA", { timeZone: tz }).slice(0, 4));
  const made: number[] = [];
  for (const p of people) {
    const lab = labelFor(p.calendar_id);
    for (const y of [year, year + 1]) {
      // 2 月 29 日：不是闰年就放 2 月 28 日
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const day = p.birth_month === 2 && p.birth_day === 29 && !leap ? 28 : p.birth_day;
      const r = await q(`INSERT INTO events (title, start, all_day, remind, created_by, created_by_id, calendar_id, birthday_user_id, template_id, label, label_id)
        SELECT $1, make_timestamptz($2, $3, $4, 0, 0, 0, $5), TRUE, TRUE, $6, $7, $8, $7, 'normal', $9, $10
        WHERE make_timestamptz($2, $3, $4, 0, 0, 0, $5) >= NOW() - interval '1 day'
          AND NOT EXISTS (SELECT 1 FROM events WHERE calendar_id = $8 AND birthday_user_id = $7 AND extract(year FROM start AT TIME ZONE $5) = $2)
        ON CONFLICT DO NOTHING RETURNING id`,
        [`🎂 ${p.name}`, y, p.birth_month, day, tz, p.name, p.id, p.calendar_id, lab?.color ?? null, lab?.id ?? null]);
      if (r[0]) { made.push(r[0].id); await logEvent(r[0].id, p.name, "created"); }
    }
  }
  return made;
}

// ---- 申请管理员 ----
export async function createAdminRequest(userId: number, calendarId: number) {
  const r = await sql`INSERT INTO admin_requests (user_id, calendar_id) VALUES (${userId}, ${calendarId}) ON CONFLICT DO NOTHING RETURNING id`;
  return r[0]?.id ?? null;
}
export async function myAdminRequest(userId: number, calendarId: number) {
  return (await sql`SELECT id, status, created_at FROM admin_requests WHERE user_id = ${userId} AND calendar_id = ${calendarId} ORDER BY id DESC LIMIT 1`)[0] ?? null;
}
export async function listAdminRequests(calendarId: number) {
  return (await sql`SELECT r.id, r.created_at, u.id AS user_id, u.name, u.email, u.emoji, u.color, u.avatar_v FROM admin_requests r JOIN users u ON u.id = r.user_id
    JOIN calendar_members m ON m.calendar_id = r.calendar_id AND m.user_id = r.user_id
    WHERE r.status = 'pending' AND r.calendar_id = ${calendarId} AND u.removed_at IS NULL ORDER BY r.id`).map(outRow);
}
export async function decideAdminRequest(id: number, approve: boolean, by: number, calendarId: number) {
  return (await sql`UPDATE admin_requests SET status = ${approve ? "approved" : "rejected"}, decided_by = ${by}, decided_at = NOW()
    WHERE id = ${id} AND calendar_id = ${calendarId} AND status = 'pending' RETURNING user_id`)[0] ?? null;
}

// ---- 通知（给管理员；同一件事 6 小时内只通知一次） ----
export async function notify(userIds: number[], kind: string, body: string, ref: string | null = null, hours = 6) {
  for (const uid of userIds) {
    await sql`INSERT INTO notifications (user_id, kind, body, ref) SELECT ${uid}, ${kind}, ${body}, ${ref}
      WHERE ${ref}::text IS NULL OR NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = ${uid} AND kind = ${kind} AND ref = ${ref} AND created_at > NOW() - make_interval(hours => ${hours}))`;
  }
}
/** 问题已经自己好了 → 把那个通知拿掉（用户不用再看到） */
export async function deleteNotifications(userId: number, kind: string, refPrefix: string) {
  await sql`DELETE FROM notifications WHERE user_id = ${userId} AND kind = ${kind} AND ref LIKE ${refPrefix + "%"}`;
}
export async function listNotifications(userId: number) {
  return (await sql`SELECT id, kind, body, ref, read_at, created_at FROM notifications WHERE user_id = ${userId} ORDER BY id DESC LIMIT 50`)
    .map((r: any) => ({ ...outRow(r), read_at: iso(r.read_at) }));
}
/** 申请已处理 → 其他管理员的同一个通知也算已读 */
export async function readNotificationsByRef(ref: string) {
  await sql`UPDATE notifications SET read_at = NOW() WHERE ref = ${ref} AND read_at IS NULL`;
}
export async function readNotifications(userId: number, upTo: number) {
  await sql`UPDATE notifications SET read_at = NOW() WHERE user_id = ${userId} AND id <= ${upTo} AND read_at IS NULL`;
}

// ---- 最新动态 ----
export async function logActivity(calendarId: number | null, userId: number | null, action: string, title: string | null = null, eventId: number | null = null, eventIds: number[] | null = null) {
  await sql`INSERT INTO activity (calendar_id, user_id, action, title, event_id, event_ids) VALUES (${calendarId}, ${userId}, ${action}, ${clean(title, 300)}, ${eventId}, ${eventIds && eventIds.length ? eventIds : null})`;
}
/** 最新动态里一次改了很多活动的那一笔：列出是哪几个活动 */
export async function activityEvents(activityId: number, calendarIds: number[]) {
  return (await q(`SELECT e.id, e.title, e.start, e.all_day, (e.deleted_at IS NOT NULL) AS deleted
    FROM activity a JOIN events e ON e.id = ANY(a.event_ids)
    WHERE a.id = $1 AND a.calendar_id = ANY($2::int[]) ORDER BY e.start`, [activityId, calendarIds])).map(outRow);
}
/** 最新动态：别人做的、我还没看的有几笔（加入之前的不算） */
export async function activityUnread(userId: number, calendarIds: number[]) {
  const [r] = await q(`SELECT COUNT(*)::int AS n FROM activity a JOIN users me ON me.id = $1
    WHERE a.calendar_id = ANY($2::int[]) AND a.id > me.activity_seen
      AND a.user_id IS DISTINCT FROM $1 AND a.created_at > me.created_at`, [userId, calendarIds]);
  return r?.n ?? 0;
}
export async function setActivitySeen(userId: number, upTo: number) {
  await sql`UPDATE users SET activity_seen = GREATEST(activity_seen, ${upTo}) WHERE id = ${userId}`;
}
export async function listActivity(calendarIds: number[], before: number | null, limit = 50) {
  // 连同活动的日期，和这个活动现在还在不在（在回收站 / 已经删掉），App 点一下可以打开
  return (await q(`SELECT a.id, a.action, a.title, a.event_id, a.created_at, a.user_id, COALESCE(cardinality(a.event_ids), 0) AS n_events,
      COALESCE(u.name, $3) AS name, u.emoji, u.color, u.avatar_v,
      e.start AS ev_start, e.all_day AS ev_all_day, (e.id IS NOT NULL) AS ev_exists, (e.deleted_at IS NOT NULL) AS ev_deleted
    FROM activity a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN events e ON e.id = a.event_id
    WHERE a.calendar_id = ANY($1::int[]) AND ($2::int IS NULL OR a.id < $2)
    ORDER BY a.id DESC LIMIT ${Math.min(100, Math.max(1, limit))}`, [calendarIds, before, UNKNOWN_USER])).map(outRow);
}
// ---- 照片备份 ----
/** 还没备份的照片和附加文件（最多 n 个） */
export async function photosToBackup(n = 30) {
  return (await sql`SELECT x.blob_key FROM (SELECT blob_key FROM photos WHERE blob_key IS NOT NULL UNION SELECT blob_key FROM event_files) x
    WHERE NOT EXISTS (SELECT 1 FROM photo_backups b WHERE b.blob_key = x.blob_key) ORDER BY x.blob_key LIMIT ${n}`).map((r: any) => String(r.blob_key));
}
export async function markPhotoBackedUp(key: string) {
  await sql`INSERT INTO photo_backups (blob_key) VALUES (${key}) ON CONFLICT (blob_key) DO UPDATE SET gone_at = NULL`;
}
/** App 里已经没有的照片 / 附加文件 → 回传（每星期备份时从备份区删掉，备份跟着 App 更新） */
export async function expiredPhotoBackups() {
  await sql`UPDATE photo_backups b SET gone_at = NOW() WHERE gone_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.blob_key = b.blob_key) AND NOT EXISTS (SELECT 1 FROM event_files f WHERE f.blob_key = b.blob_key)`;
  await sql`UPDATE photo_backups b SET gone_at = NULL WHERE gone_at IS NOT NULL
    AND (EXISTS (SELECT 1 FROM photos p WHERE p.blob_key = b.blob_key) OR EXISTS (SELECT 1 FROM event_files f WHERE f.blob_key = b.blob_key))`;
  return (await sql`SELECT blob_key FROM photo_backups WHERE gone_at IS NOT NULL LIMIT 200`).map((r: any) => String(r.blob_key));
}
export async function forgetPhotoBackup(key: string) {
  await sql`DELETE FROM photo_backups WHERE blob_key = ${key}`;
}
export async function photoBackupStats() {
  const [r] = await sql`SELECT (SELECT COUNT(*) FROM photos WHERE blob_key IS NOT NULL)::int AS photos,
    (SELECT COUNT(*) FROM photo_backups b WHERE EXISTS (SELECT 1 FROM photos p WHERE p.blob_key = b.blob_key))::int AS backed, (SELECT MAX(copied_at) FROM photo_backups) AS last`;
  return r;
}


// ---- 重复活动：一组规则（event_series）+ 每一次都是一个普通活动 ----
const SERIES_COLS = `id, calendar_id, freq, every, weekdays, monthly_by, monthdays, nth, first_date::text AS first_date, until_date::text AS until_date,
  exdates::text[] AS exdates, tpl, generated_to::text AS generated_to, created_by_id`;
const outSeries = (s: any) => (s ? { ...s, weekdays: s.weekdays ? s.weekdays.map(Number) : null, monthdays: s.monthdays ? s.monthdays.map(Number) : null, exdates: s.exdates || [] } : null);
export async function createSeries(s: { calendar_id: number | null; freq: string; every: number; weekdays: number[] | null; monthly_by: string | null; monthdays: number[] | null; nth: number[][] | null; first_date: string; until_date: string | null; exdates?: string[] | null; tpl: any; created_by_id: number | null }) {
  const [r] = await sql`INSERT INTO event_series (calendar_id, freq, every, weekdays, monthly_by, monthdays, nth, first_date, until_date, exdates, tpl, created_by_id)
    VALUES (${s.calendar_id}, ${s.freq}, ${s.every}, ${s.weekdays}, ${s.monthly_by}, ${s.monthdays}, ${s.nth == null ? null : JSON.stringify(s.nth)}::jsonb, ${s.first_date}, ${s.until_date},
      ${s.exdates || []}::date[], ${JSON.stringify(s.tpl)}::jsonb, ${s.created_by_id}) RETURNING id`;
  return r.id as number;
}
export async function getSeries(id: number | null | undefined) {
  if (!id) return null;
  return outSeries((await q(`SELECT ${SERIES_COLS} FROM event_series WHERE id = $1`, [id]))[0]);
}
export async function setSeriesUntil(id: number, until: string | null) {
  await sql`UPDATE event_series SET until_date = ${until} WHERE id = ${id}`;
}
export async function setSeriesTpl(id: number, tpl: any) {
  await sql`UPDATE event_series SET tpl = ${JSON.stringify(tpl)}::jsonb WHERE id = ${id}`;
}
export async function setSeriesGenerated(id: number, to: string) {
  await sql`UPDATE event_series SET generated_to = ${to} WHERE id = ${id}`;
}
export async function addSeriesExdate(id: number, ymd: string) {
  await sql`UPDATE event_series SET exdates = array_append(exdates, ${ymd}::date) WHERE id = ${id} AND NOT (${ymd}::date = ANY(exdates))`;
}
/** 还要补活动的重复规则（还没建立到 horizon，而且还没结束） */
export async function seriesToExtend(horizon: string) {
  return (await sql`SELECT id, calendar_id FROM event_series WHERE (generated_to IS NULL OR generated_to < ${horizon}::date)
    AND (until_date IS NULL OR generated_to IS NULL OR until_date > generated_to) ORDER BY id`) as { id: number; calendar_id: number | null }[];
}
/** 这组重复里的活动（没删掉的）；from = 从哪一天开始（含） */
export async function seriesEvents(seriesId: number, from: string | null = null) {
  return (await sql`SELECT id, series_date::text AS series_date FROM events WHERE series_id = ${seriesId} AND deleted_at IS NULL
    AND (${from}::date IS NULL OR series_date >= ${from}::date) ORDER BY series_date`) as { id: number; series_date: string }[];
}
export async function setEventSeries(eventId: number, seriesId: number | null, ymd: string | null) {
  await sql`UPDATE events SET series_id = ${seriesId}, series_date = ${ymd} WHERE id = ${eventId}`;
}
/** 补上一次（这一天还没有才建立，包括已经删掉的也不补）→ 新活动 id */
export async function insertOccurrence(seriesId: number, calendarId: number | null, t: any, ymd: string, start: string, end: string | null) {
  // 已经有一个一模一样的活动（同一个日历、同标题、同时间、还不是重复的）→ 直接把它算进这组重复，不另外建立
  const title = clean(t.title, 300) || "(无标题)";
  const adopted = await sql`UPDATE events SET series_id = ${seriesId}, series_date = ${ymd}::date
    WHERE id = (SELECT id FROM events WHERE calendar_id IS NOT DISTINCT FROM ${calendarId} AND deleted_at IS NULL AND series_id IS NULL
      AND title = ${title} AND start = ${start} AND all_day = ${!!t.all_day}
      AND NOT EXISTS (SELECT 1 FROM events x WHERE x.series_id = ${seriesId} AND x.series_date = ${ymd}::date) ORDER BY id LIMIT 1)
    RETURNING id`;
  if (adopted[0]) return null;
  const r = await sql`INSERT INTO events (title, start, "end", all_day, notes, label, member_id, remind, created_by, calendar_id,
      template_id, brand, soft, sales_type, label_id, created_by_id, person_id, extra, series_id, series_date, location, url, reminders, time_zone)
    SELECT ${clean(t.title, 300) || "(无标题)"}, ${start}, ${end}, ${!!t.all_day}, ${clean(t.notes, 5000)}, ${checkLabel(t.label)}, ${t.member_id ?? null},
      ${t.remind === undefined ? true : !!t.remind}, ${clean(t.created_by, 60)}, ${calendarId}, ${t.template_id ?? null}, ${t.brand ?? null}, ${t.soft ?? null},
      ${t.sales_type ?? null}, ${t.label_id ?? null}, ${t.created_by_id ?? null}, ${t.person_id ?? null}, ${t.extra == null ? null : JSON.stringify(t.extra)}::jsonb,
      ${seriesId}, ${ymd}::date, ${t.location ?? null}, ${t.url ?? null}, ${remJson(t.reminders ?? null)}::jsonb, ${t.all_day ? null : cleanTimeZone(t.time_zone)}
    WHERE NOT EXISTS (SELECT 1 FROM events WHERE series_id = ${seriesId} AND series_date = ${ymd}::date)
    RETURNING id`;
  if (!r[0]) return null;
  await logEvent(r[0].id, t.created_by, "created");
  return r[0].id as number;
}

// ---------- 附加文件 ----------
export async function addFile(f: { event_id: number; blob_key: string; name: string; mime: string; size: number; author: string | null }) {
  const [r] = await sql`INSERT INTO event_files (event_id, blob_key, name, mime, size, author)
    VALUES (${f.event_id}, ${f.blob_key}, ${clean(f.name, 200) || "file"}, ${f.mime}, ${f.size}, ${clean(f.author, 60)}) RETURNING id, event_id, name, mime, size, author, created_at`;
  return { ...r, created_at: iso(r.created_at) };
}
export async function listFiles(eventId: number) {
  return (await sql`SELECT id, name, mime, size, author, created_at FROM event_files WHERE event_id = ${eventId} ORDER BY id`).map((r: any) => ({ ...r, created_at: iso(r.created_at) }));
}
export async function getFile(id: number) {
  return (await sql`SELECT * FROM event_files WHERE id = ${id}`)[0] ?? null;
}
export async function deleteFile(id: number) {
  await sql`DELETE FROM event_reactions WHERE target_type = 'file' AND target_id = ${id}`;
  return (await sql`DELETE FROM event_files WHERE id = ${id} RETURNING id`).length > 0;
}

/** 资料库现在多大（bytes），免费版上限 500 MB */
export async function databaseBytes() {
  const [r] = await sql`SELECT pg_database_size(current_database())::bigint AS n`;
  return Number(r.n);
}

/** 意见回馈 */
export async function addFeedback(f: { user_id: number; calendar_id: number | null; body: string; page: string; device: string; shot_key: string | null }) {
  const [r] = await sql`INSERT INTO feedback (user_id, calendar_id, body, page, device, shot_key) VALUES (${f.user_id}, ${f.calendar_id}, ${f.body}, ${f.page}, ${f.device}, ${f.shot_key}) RETURNING id, created_at`;
  return r;
}
export async function feedbackToday(userId: number) {
  const [r] = await sql`SELECT COUNT(*)::int AS n FROM feedback WHERE user_id = ${userId} AND created_at > now() - interval '1 day'`;
  return r.n as number;
}

// ---------- 防止重复新增（x-op-key） ----------
/** 占用一个编号：新的 → { fresh: true }；做过的 → { status, body }；正在处理 → { busy: true }（卡住超过 2 分钟当作没做过） */
export async function claimOpKey(userId: number, key: string): Promise<{ fresh?: boolean; busy?: boolean; status?: number; body?: string }> {
  if ((await q(`INSERT INTO op_keys (user_id, key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`, [userId, key])).length) return { fresh: true };
  const old = (await q(`SELECT status, body, created_at < now() - interval '2 minutes' AS stale FROM op_keys WHERE user_id = $1 AND key = $2`, [userId, key]))[0];
  if (!old) return claimOpKey(userId, key);
  if (old.status) return { status: old.status, body: old.body ?? "" };
  if (old.stale && (await q(`UPDATE op_keys SET created_at = now() WHERE user_id = $1 AND key = $2 AND status IS NULL AND created_at < now() - interval '2 minutes' RETURNING 1`, [userId, key])).length) return { fresh: true };
  return { busy: true };
}
export async function finishOpKey(userId: number, key: string, status: number, body: string) {
  await q(`UPDATE op_keys SET status = $3, body = $4 WHERE user_id = $1 AND key = $2`, [userId, key, status, body]);
}
export async function dropOpKey(userId: number, key: string) {
  await q(`DELETE FROM op_keys WHERE user_id = $1 AND key = $2 AND status IS NULL`, [userId, key]);
}
export async function cleanOpKeys() {
  await q(`DELETE FROM op_keys WHERE created_at < now() - interval '24 hours'`);
}

// ---------- Google 授权：版本、每次连接、要撤销的 token（PR3） ----------
// 锁的顺序：日历 → 授权版本（google_oauth_state）→ 这一次连接（google_oauth_attempts）→ 其他
async function lockOAuthState(userId: number) {
  await sql`INSERT INTO google_oauth_state (user_id) VALUES (${userId}) ON CONFLICT DO NOTHING`;
  return Number((await sql`SELECT gen FROM google_oauth_state WHERE user_id = ${userId} FOR UPDATE`)[0].gen);
}
/** 开始一次连接：版本 +1（比较旧、还没完成的连接都失效，不能盖掉新的），记下这一次 */
export async function startOAuthAttempt(userId: number, gmailLc: string, calendarId: number | null = null) {
  return tx(async () => {
    const gen = (await lockOAuthState(userId)) + 1;
    await sql`UPDATE google_oauth_state SET gen = ${gen} WHERE user_id = ${userId}`;
    await sql`UPDATE google_oauth_attempts SET status = 'expired', finished_at = now() WHERE user_id = ${userId} AND status = 'started'`;
    const [a] = await sql`INSERT INTO google_oauth_attempts (user_id, gen, gmail_lc, calendar_id) VALUES (${userId}, ${gen}, ${gmailLc}, ${calendarId}) RETURNING id`;
    return Number(a.id);
  });
}
/** 这一次连接现在的状态（不锁；只用来决定要不要去换 token） */
export async function getOAuthAttempt(id: number) {
  return (await sql`SELECT a.*, s.gen AS cur_gen FROM google_oauth_attempts a LEFT JOIN google_oauth_state s ON s.user_id = a.user_id WHERE a.id = ${id}`)[0] ?? null;
}
/** 交易里：锁住版本 → 锁住这一次；还有效（started、版本一样）→ true */
export async function lockAttemptValid(userId: number, attemptId: number) {
  const gen = await lockOAuthState(userId);
  const a = (await sql`SELECT status, gen, user_id FROM google_oauth_attempts WHERE id = ${attemptId} FOR UPDATE`)[0];
  return !!a && Number(a.user_id) === userId && a.status === "started" && Number(a.gen) === gen;
}
/** 只改还在 started 的（重复呼叫不会改两次） */
export async function finishAttempt(attemptId: number, status: "committed" | "failed" | "late_result_queued", fromStatuses = ["started"]) {
  return (await sql`UPDATE google_oauth_attempts SET status = ${status}, finished_at = now() WHERE id = ${attemptId} AND status = ANY(${fromStatuses}::text[]) RETURNING id`).length > 0;
}
/** 中断连结（交易里）：版本 +1、还没完成的连接全部失效、旧 token 排进撤销、删掉连结 → 一起 */
export async function expireOAuthForDisconnect(userId: number) {
  const gen = (await lockOAuthState(userId)) + 1;
  await sql`UPDATE google_oauth_state SET gen = ${gen} WHERE user_id = ${userId}`;
  await sql`SELECT id FROM google_oauth_attempts WHERE user_id = ${userId} AND status = 'started' ORDER BY id FOR UPDATE`;
  await sql`UPDATE google_oauth_attempts SET status = 'expired', finished_at = now() WHERE user_id = ${userId} AND status = 'started'`;
  return (await sql`SELECT * FROM google_links WHERE user_id = ${userId} FOR UPDATE`)[0] ?? null;
}
/** 中断时要处理哪些连结帐号：已经有连结的那个，加上这个日历还没完成的连接（自己或自己的同步帐号） */
export async function disconnectTargets(ownerId: number, calendarId: number, linked: number | null) {
  const rows = await sql`SELECT DISTINCT a.user_id FROM google_oauth_attempts a JOIN users u ON u.id = a.user_id
    WHERE a.status = 'started' AND a.calendar_id = ${calendarId} AND (a.user_id = ${ownerId} OR u.link_owner = ${ownerId})`;
  return [...new Set([...(linked ? [linked] : []), ...rows.map((r: any) => Number(r.user_id))])].sort((a, b) => a - b);
}
/** 排进撤销（同一个 token 只排一次）。true = 新排的 */
export async function insertRevoke(r: { fp: string; enc: string; gmail: string; source: string; attemptId?: number | null; delayMin?: number }) {
  return (await sql`INSERT INTO google_revoke_outbox (token_fp, token_enc, gmail_lc, source, attempt_id, next_try_at)
    VALUES (${r.fp}, ${r.enc}, ${r.gmail.toLowerCase()}, ${r.source}, ${r.attemptId ?? null}, now() + make_interval(mins => ${r.delayMin ?? 20}))
    ON CONFLICT (token_fp) DO NOTHING RETURNING id`).length > 0;
}
/** 领取到期的（一句完成；两个 worker 同时领也不会领到同一笔）；租约过期的 processing 也可以重新领 */
export async function claimRevokes(owner: string, limit = 5, leaseSec = 120) {
  return q(`UPDATE google_revoke_outbox SET status = 'processing', lease_owner = $1, lease_until = now() + make_interval(secs => $3), attempts = attempts + 1
    WHERE id IN (SELECT id FROM google_revoke_outbox
      WHERE (status = 'pending' AND next_try_at <= now()) OR (status = 'processing' AND lease_until < now())
      ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)
    RETURNING id, token_enc, gmail_lc, attempts`, [owner, limit, leaseSec]);
}
/** 这个 Gmail 现在还在用吗（有连结 → 不能撤销：Google 会连现在的连结一起撤销）；有 15 分钟内还没完成的连接 → 晚点再看 */
export async function gmailInUse(gmailLc: string) {
  const link = (await sql`SELECT 1 FROM google_links WHERE lower(gmail) = ${gmailLc} LIMIT 1`).length > 0;
  const pending = (await sql`SELECT 1 FROM google_oauth_attempts WHERE gmail_lc = ${gmailLc} AND status = 'started' AND created_at > now() - interval '15 minutes' LIMIT 1`).length > 0;
  return { link, pending };
}
/** 结果：只有自己领的（租约还是自己的）才写 */
export async function finishRevoke(id: number, owner: string, done: boolean, result: string, retryMin = 0) {
  return (done
    ? await sql`UPDATE google_revoke_outbox SET status = 'done', result = ${result}, token_enc = NULL, done_at = now(), lease_owner = NULL, lease_until = NULL
        WHERE id = ${id} AND status = 'processing' AND lease_owner = ${owner} RETURNING id`
    : await sql`UPDATE google_revoke_outbox SET status = 'pending', result = ${result}, next_try_at = now() + make_interval(mins => ${retryMin}), lease_owner = NULL, lease_until = NULL
        WHERE id = ${id} AND status = 'processing' AND lease_owner = ${owner} RETURNING id`).length > 0;
}
/** 做完 30 天以上的撤销记录、连接记录：删掉 */
export async function cleanOAuthHistory() {
  await sql`DELETE FROM google_revoke_outbox WHERE status = 'done' AND done_at < now() - interval '30 days'`;
  await sql`DELETE FROM google_oauth_attempts WHERE status <> 'started' AND created_at < now() - interval '30 days'
    AND NOT EXISTS (SELECT 1 FROM google_revoke_outbox o WHERE o.attempt_id = google_oauth_attempts.id AND o.status <> 'done')`;
  await sql`UPDATE google_oauth_attempts SET status = 'expired', finished_at = now() WHERE status = 'started' AND created_at < now() - interval '1 day'`;
}
