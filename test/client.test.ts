// 帐号和日历隔离（后端）：旧网页不能写、x-op-user、严格日历、注册取消、CORS、资料库连不上回 503
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/client.test.ts
import pg from "pg";
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "" })) Deno.env.set(k, v);
for (const k of ["GMAIL_USER", "GMAIL_APP_PASSWORD", "SUPABASE_SERVICE_ROLE_KEY", "MIN_CLIENT"]) Deno.env.delete(k);
const dir = await Deno.makeTempDir(); Deno.env.set("LOCAL_PHOTO_DIR", dir);
const { handle } = await import("../supabase/functions/api/index.ts");
const { NO_CLIENT_OK, isDbDown } = await import("../supabase/functions/api/lib/client.mts");
const dbm = await import("../supabase/functions/api/lib/db.mts");
const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, event_series, saved_backups, photo_backups, password_resets, reset_attempts, revoked_tokens, login_attempts, push_subscriptions RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 500)}`); if (!ok) fails++; };
const flush = async () => { for (;;) { const p = ((globalThis as any).__pending ??= []).splice(0); if (!p.length) return; await Promise.all(p); } };
async function call(tok: string | null, method: string, path: string, body?: unknown, h: Record<string, string> = {}) {
  const form = body instanceof FormData;
  const res = await handle(new Request(`http://localhost/api/${path}`, { method, headers: { ...(form ? {} : { "content-type": "application/json" }), "x-lang": "zh", ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...h }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) }));
  const data = await res.json().catch(() => null); await flush();
  return { status: res.status, data: data as any, headers: res.headers };
}
const mk = async (n: string, done = true) => { const r = (await call(null, "POST", "auth/signup", { email: `${n}@test.com`, name: n, password: "abc123!x" })).data; if (done) await call(r.token, "PATCH", "auth/me", { onboarded: true }); return { t: r.token as string, id: r.user.id as number }; };
const files = () => { const out: string[] = []; const walk = (d: string) => { for (const e of Deno.readDirSync(d)) e.isDirectory ? walk(`${d}/${e.name}`) : out.push(`${d}/${e.name}`); }; walk(dir); return out.sort().join(); };
/** 全部资料表的内容 + 照片档案 → 一个指纹 */
const tables = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map((x) => x.tablename);
const snap = async (skip: string[] = []) => { const o: Record<string, string> = { files: files() }; for (const x of tables) if (!skip.includes(x)) o[x] = (await db.query(`SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) h, count(*)::int n FROM "${x}" r`)).rows.map((y) => `${y.n}:${y.h}`)[0]; return o; };
const diff = (a: any, b: any) => Object.keys(a).filter((k) => a[k] !== b[k]);
const day = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
const ev = (title: string) => ({ title, template_id: "normal", start: `${day}T02:00:00.000Z`, end: `${day}T03:00:00.000Z` });

const A = await mk("a"), B = await mk("b");
const c1 = (await call(A.t, "POST", "calendars", { name: "A1" })).data.id, c2 = (await call(A.t, "POST", "calendars", { name: "A2" })).data.id, cb = (await call(B.t, "POST", "calendars", { name: "B1" })).data.id;
const X = { "x-client": "2" }, H = (u: { id: number }, cal: unknown = c1) => ({ ...X, "x-op-user": String(u.id), "x-cal": String(cal), "x-cal-strict": "1" });
const e1 = (await call(A.t, "POST", "events", ev("one"), H(A))).data.id;
const png = () => new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });
const post = () => { const f = new FormData(); f.append("text", "hi"); f.append("photos", png()); return f; };
const upl = () => { const f = new FormData(); f.append("files", new File(["x"], "x.txt")); return f; };
await call(A.t, "POST", `events/${e1}/posts`, post(), H(A)); await call(A.t, "POST", `events/${e1}/files`, upl(), H(A));
const one = async (s: string) => (await db.query(s)).rows[0]?.id;
const ph = await one("SELECT id FROM photos"), cm = await one("SELECT id FROM comments"), fi = await one("SELECT id FROM event_files");
const mem = (await call(A.t, "GET", "members", undefined, { "x-cal": String(c1) })).data[0]?.id;
const inv = (await call(A.t, "POST", `calendars/${c1}/invite`, { email: "b@test.com" })).data.token;
const e2 = (await call(A.t, "POST", "events", ev("trash"), H(A))).data.id; await call(A.t, "DELETE", `events/${e2}`, undefined, H(A));
const chat = () => { const f = new FormData(); f.append("message", "hi"); return f; }, fb = () => { const f = new FormData(); f.append("text", "hi"); return f; };

// ---------- 63 个会写资料的 API（55 个要 x-client，8 个例外） ----------
const OPEN: [string, string, unknown][] = [
  ["POST", "auth/signup", { email: "n@test.com", name: "n", password: "abc123!x" }], ["POST", "auth/login", { email: "a@test.com", password: "abc123!x" }], ["POST", "auth/forgot", { email: "a@test.com" }],
  ["POST", "auth/reset", { email: "a@test.com", code: "000000", password: "abc123!x" }], ["POST", "auth/cancel", { token: "x" }], ["POST", "auth/logout", {}], ["POST", "google/push", {}], ["POST", "push/ack", { endpoint: "https://fcm.googleapis.com/none", ts: Date.now() }]];
const WRITES: [string, string, unknown?][] = [
  ["DELETE", "auth/me"], ["PUT", "auth/me/avatar", { data: "data:image/png;base64,AAAA" }], ["DELETE", "auth/me/avatar"], ["PATCH", "auth/me", { name: "zzz" }], ["POST", "auth/password", { oldPassword: "abc123!x", newPassword: "abc123!y" }],
  ["POST", "events", ev("old page")], ["POST", "events/bulk-ticks", { items: [{ id: e1, template_id: "normal" }] }], ["POST", `events/${e1}/posts`, "form"], ["POST", `events/${e1}/sync`, {}], ["POST", `events/${e1}/reactions`, { type: "comment", target: cm, emoji: "👍" }],
  ["POST", `events/${e1}/files`, "files"], ["PATCH", `events/${e1}`, { title: "changed" }], ["DELETE", `events/${e1}`], ["POST", `photos/${ph}/comments`, { body: "x" }], ["DELETE", `photos/${ph}`],
  ["POST", "feedback", "fb"], ["POST", "push/test", {}], ["POST", "push/subscribe", { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) } }], ["POST", "push/unsubscribe", { endpoint: "x" }],
  ["DELETE", `files/${fi}`], ["DELETE", `comments/${cm}`], ["PUT", "dashboard/exclude", { id: e1, excluded: true }], ["PUT", "dashboard/rates", { brand: "WM", cat: "photo", from: "2026-12-01", list: 1000 }], ["DELETE", "dashboard/rates?brand=WM&cat=photo&from=2026-12-01"],
  ["PUT", "event-templates", { templates: [] }], ["PUT", "label-list", { labels: [] }], ["POST", "label-list", { name: "L", color: "5" }],
  ["POST", "calendars", { name: "new" }], ["PATCH", `calendars/${c1}`, { name: "zz" }], ["POST", `calendars/${c1}/transfer`, { userId: B.id }], ["PATCH", `calendars/${c1}/people/${B.id}`, { role: "viewer" }], ["DELETE", `calendars/${c1}/people/${A.id}`],
  ["POST", `calendars/${c1}/invite`, { email: "q@test.com" }], ["DELETE", `calendars/${c1}/invites/${inv}`], ["DELETE", `calendars/${c1}/invite`], ["POST", "join", { token: inv }],
  ["POST", `trash/${e2}/restore`, {}], ["DELETE", `people/${B.id}`], ["POST", "admin-request", {}], ["POST", "notifications/read", { upTo: 9 }], ["POST", "activity/seen", { upTo: 1 }],
  ["POST", "members", { name: "m" }], ["PATCH", `members/${mem}`, { name: "m2" }], ["DELETE", `members/${mem}`],
  ["POST", "google/connect", { gmail: "a@gmail.com" }], ["POST", "google/disconnect", {}], ["PUT", "google/calendars/x", { enabled: false }], ["POST", "google/sync-calendar", { calendarId: "x" }], ["POST", "google/pull", {}], ["POST", "google/sync-all", {}],
  ["POST", "admin/requests/1", { approve: true }], ["PUT", `admin/list/${B.id}`, {}], ["DELETE", `admin/list/${B.id}`], ["PUT", "settings/timezone", { timezone: "Asia/Tokyo" }], ["POST", "chat", "chat"]];
const mkBody = (b: unknown) => (b === "form" ? post() : b === "files" ? upl() : b === "chat" ? chat() : b === "fb" ? fb() : b);
check("清单：63 个写入 = 55 个要 x-client + 8 个例外", WRITES.length === 55 && OPEN.length === 8 && NO_CLIENT_OK.size === 8 && OPEN.every(([m, p]) => NO_CLIENT_OK.has(`${m} ${p}`)), [WRITES.length, OPEN.length]);
// 代码里每一个写入路径的第一段都在清单里（新增 API 时提醒更新清单）
const src = await Deno.readTextFile(new URL("../supabase/functions/api/routes/api.mts", import.meta.url));
const heads = new Set([...src.matchAll(/\b(?:r|seg\[0\]) === "([\w-]+)"/g)].map((m) => m[1]));
const writeHeads = new Set([...WRITES, ...OPEN].map(([, p]) => p.split(/[/?]/)[0])), readOnly = ["config", "photos"];
check("清单没有漏掉的 API 类别", [...heads].every((h) => writeHeads.has(h) || readOnly.includes(h)), [...heads].filter((h) => !writeHeads.has(h)));

check("还没打开 MIN_CLIENT：旧网页照旧可以写", (await call(A.t, "POST", "notifications/read", { upTo: 0 })).status === 200);
Deno.env.set("MIN_CLIENT", "2");
let s0 = await snap(), bad: string[] = [];
for (const [m, p, b] of WRITES) for (const h of [{}, { "x-client": "1" }] as Record<string, string>[]) { const r = await call(A.t, m, p, mkBody(b), { "x-cal": String(c1), ...h }); if (r.status !== 503) bad.push(`${m} ${p} ${r.status}`); }
check("55 个 API 没有 x-client: 2 → 全部 503", !bad.length, bad);
let s1 = await snap();
check("…资料库每一张表和照片档案都没有变", !diff(s0, s1).length, diff(s0, s1));
bad = [];
for (const [m, p, b] of OPEN) { const r = await call(p === "auth/logout" ? (await mk("lo" + Date.now())).t : null, m, p, b); if (r.status === 503 && !/忘记密码功能/.test(r.data?.error)) bad.push(`${m} ${p} ${JSON.stringify(r.data)}`); }
check("8 个例外：不带 x-client 也可以", !bad.length, bad);
s0 = await snap(); bad = [];
for (const [m, p, b] of OPEN) for (const [m2, p2] of [[m === "POST" ? "PUT" : "POST", p], ["DELETE", p], [m, p + "/x"]]) { const r = await call(A.t, m2, p2, b); if (r.status !== 503) bad.push(`${m2} ${p2} ${r.status}`); }
check("例外换 method 或多一段路径 → 503", !bad.length && !diff(s0, await snap()).length, bad);
check("没有的 API、奇怪的 method 也一样预设拒绝", (await call(A.t, "POST", "brand-new-api", {})).status === 503 && (await call(A.t, "PROPFIND", "events")).status === 503);
check("旧网页还可以看资料", (await call(A.t, "GET", "events")).status === 200 && (await call(A.t, "GET", "auth/me")).status === 200);
let r = await call(null, "GET", "health");
check("旧网页的通知条：请关掉 App 再打开", r.data.problems[0]?.id === "client:update", r.data);
check("新网页没有这条", !(await call(null, "GET", "health", undefined, X)).data.problems.some((p: any) => p.id === "client:update"));

// ---------- x-op-user ----------
s0 = await snap(); bad = [];
for (const [m, p, b] of WRITES) { const x = await call(B.t, m, p, mkBody(b), H(A)); if (x.status !== 409 || x.data.code !== "op_user") bad.push(`${m} ${p} ${x.status}`); }
check("画面是 A、钥匙是 B → 55 个全部 409，什么都没变", !bad.length && !diff(s0, await snap()).length, bad);
check("看资料也一样 409", (await call(B.t, "GET", "events", undefined, { ...X, "x-op-user": String(A.id) })).status === 409);
check("新网页的写入没有写是谁 → 400", (await call(A.t, "POST", "events", ev("x"), { ...X, "x-cal": String(c1), "x-cal-strict": "1" })).status === 400);

// ---------- 严格日历 ----------
const last = async (id: number) => (await db.query("SELECT last_calendar_id l FROM users WHERE id = $1", [id])).rows[0].l;
const V = await mk("v"), vi = (await call(A.t, "POST", `calendars/${c1}/invite`, { email: "v@test.com", role: "viewer" }, H(A))).data.token; await call(V.t, "POST", "join", { token: vi }, { ...X, "x-op-user": String(V.id) });
const cv = (await call(V.t, "POST", "calendars", { name: "V" }, { ...X, "x-op-user": String(V.id) })).data.id;
await db.query("UPDATE users SET last_calendar_id = $1 WHERE id = $2", [c2, A.id]);
s0 = await snap();
const st: Record<string, number> = {};
for (const c of ["", "0", "abc", "1.5", "-1"]) { const h: any = H(A); if (c === "") delete h["x-cal"]; else h["x-cal"] = c; st[`cal=${c}`] = (await call(A.t, "POST", "events", ev("x"), h)).status; }
check("没有 / 不对的日历编号 → 400", Object.values(st).every((x) => x === 400), st);
check("别人的日历、不存在的日历 → 403", (await call(A.t, "POST", "events", ev("x"), H(A, cb))).status === 403 && (await call(A.t, "POST", "events", ev("x"), H(A, 999999))).status === 403);
const vs = [await call(V.t, "POST", "events", ev("x"), H(V)), await call(V.t, "PATCH", `events/${e1}`, { title: "v" }, H(V)), await call(V.t, "DELETE", `comments/${cm}`, undefined, H(V)), await call(V.t, "DELETE", `photos/${ph}`, undefined, H(V)), await call(V.t, "DELETE", `files/${fi}`, undefined, H(V))].map((x) => x.status);
check("只能查看 → 403", vs.every((x) => x === 403), vs);
const wrong = [await call(A.t, "PATCH", `events/${e1}`, { title: "w" }, H(A, c2)), await call(A.t, "DELETE", `events/${e1}`, undefined, H(A, c2)), await call(A.t, "POST", `events/${e1}/posts`, post(), H(A, c2)), await call(A.t, "DELETE", `comments/${cm}`, undefined, H(A, c2)), await call(A.t, "DELETE", `photos/${ph}`, undefined, H(A, c2))].map((x) => x.status);
check("活动在自己的另一个日历 → 403（不是 404，网页不会当成已删除）", wrong.every((x) => x === 403), wrong);
check("没有这个活动 → 404", (await call(A.t, "DELETE", "events/999999", undefined, H(A))).status === 404);
check("登录不对 → 401", (await call("bad.token", "POST", "events", ev("x"), H(A))).status === 401);
s1 = await snap();
check("以上全部：0 写入，「上次用的日历」没变", !diff(s0, s1).length && (await last(A.id)) === c2, diff(s0, s1));
r = await call(A.t, "POST", "events", ev("right place"), H(A));
check("成功的写入：存在指定的日历，也不改「上次用的日历」", r.data.calendar_id === c1 && (await last(A.id)) === c2, r.data);
await call(B.t, "POST", "join", { token: inv }, { ...X, "x-op-user": String(B.id) });
check("加入后可以写", (await call(B.t, "POST", "events", ev("b in a"), H(B))).status === 200);
await call(A.t, "DELETE", `people/${B.id}`, undefined, H(A));
const n0 = (await db.query("SELECT count(*)::int n FROM events")).rows[0].n;
check("被移出日历 → 403，所有日历都多 0 个", (await call(B.t, "POST", "events", ev("gone"), H(B))).status === 403 && (await db.query("SELECT count(*)::int n FROM events")).rows[0].n === n0);
// GET 可能写内部维护资料（上次用的日历、生日…），但不能动用户内容
s0 = await snap();
for (const p of ["auth/me", "calendars", "config", "events", `events/${e1}`, "people", "activity", "activity/unread", "notifications", "trash", "dashboard", "members", "admin/storage", "admin/backup/info", "admin/list", "google/calendars", "settings", "push/key", "label-list"]) await call(A.t, "GET", p, undefined, { ...X, "x-op-user": String(A.id), "x-cal": String(c1) });
s1 = await snap();
check("GET 不改用户内容（只可能动 users 的上次日历和 kv）", diff(s0, s1).every((k) => ["users", "kv"].includes(k)), diff(s0, s1));

// ---------- 注册取消 ----------
const U = await mk("half", false), W = await mk("half2", false);
const users = async () => (await db.query("SELECT count(*)::int n FROM users")).rows[0].n;
let n = await users();
const canc = async (b: unknown) => (await call(null, "POST", "auth/cancel", b)).data;
const cs = [await canc({ token: U.t }), await canc({ token: U.t, uid: W.id }), await canc({ token: U.t, uid: "" }), await canc({ uid: U.id }), await canc({ token: A.t, uid: A.id }), await canc({ token: "x.y", uid: U.id })];
check("POST /auth/cancel 没有 uid、uid 不同、已完成、钥匙不对 → ok: false，账号 0 个被删", cs.every((x) => x.ok === false) && (await users()) === n, cs);
check("DELETE /auth/me 但画面是别人 → 409，没删", (await call(U.t, "DELETE", "auth/me", undefined, { ...X, "x-op-user": String(W.id) })).status === 409 && (await users()) === n);
check("已完成 → 400，没删", (await call(A.t, "DELETE", "auth/me", undefined, { ...X, "x-op-user": String(A.id) })).status === 400 && (await users()) === n);
await call(W.t, "POST", "calendars", { name: "W" }, { ...X, "x-op-user": String(W.id) });
r = await call(W.t, "DELETE", "auth/me", undefined, { ...X, "x-op-user": String(W.id) });
check("未完成但已有日历 → 200 ok: false，没删", r.status === 200 && r.data.ok === false && r.data.reason === "has_calendar" && (await users()) === n, r);
r = await call(U.t, "DELETE", "auth/me", undefined, { ...X, "x-op-user": String(U.id) });
check("未完成、没有日历 → 只删自己", r.data.ok === true && (await users()) === n - 1 && !(await dbm.getUser(U.id)), r);
check("删掉以后那把钥匙 → 401", (await call(U.t, "GET", "auth/me")).status === 401);
const [y1, y2] = [await mk("young", false), await mk("stale", false)];
await db.query("UPDATE users SET created_at = NOW() - INTERVAL '2 hours' WHERE id = ANY($1)", [[y2.id, W.id, A.id]]);
check("排程：只删超过 1 小时、未完成、没日历的", (await dbm.dropUnfinishedSignups()) === 1 && !(await dbm.getUser(y2.id)) && !!(await dbm.getUser(y1.id)) && !!(await dbm.getUser(W.id)) && !!(await dbm.getUser(A.id)));

// 没删掉、但不是因为有日历 → 不能说 has_calendar（用资料库触发器模拟删不掉）
const Z = await mk("zz", false);
await db.query(`CREATE FUNCTION pg_temp_block() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id = ${Z.id} THEN RETURN NULL; END IF; RETURN OLD; END $$`); await db.query("CREATE TRIGGER t_block BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION pg_temp_block()");
r = await call(Z.t, "DELETE", "auth/me", undefined, { ...X, "x-op-user": String(Z.id) });
check("其他原因没删掉 → reason 不是 has_calendar", r.data.ok === false && r.data.reason === "unknown", r.data);
await db.query("DROP TRIGGER t_block ON users"); await db.query("DROP FUNCTION pg_temp_block()");

// ---------- 全部 GET：只可能写自己的、这个日历的 ----------
{
  const N = await mk("rn"), M = await mk("rm"), hdr = (u: { id: number }, c: unknown) => ({ ...X, "x-op-user": String(u.id), "x-cal": String(c) });
  const n1 = (await call(N.t, "POST", "calendars", { name: "N1" }, { ...X, "x-op-user": String(N.id) })).data.id, n2 = (await call(N.t, "POST", "calendars", { name: "N2" }, { ...X, "x-op-user": String(N.id) })).data.id, m1 = (await call(M.t, "POST", "calendars", { name: "M1" }, { ...X, "x-op-user": String(M.id) })).data.id;
  const ne = (await call(N.t, "POST", "events", ev("n"), H(N, n1))).data.id, nt = (await call(N.t, "POST", "events", ev("nt"), H(N, n1))).data.id; await call(N.t, "DELETE", `events/${nt}`, undefined, H(N, n1));
  await call(N.t, "POST", `events/${ne}/posts`, post(), H(N, n1)); await call(N.t, "POST", `events/${ne}/files`, upl(), H(N, n1));
  const np = await one(`SELECT id FROM photos WHERE event_id = ${ne}`), nf = await one(`SELECT id FROM event_files WHERE event_id = ${ne}`), na = await one(`SELECT id FROM activity WHERE calendar_id = ${n1}`);
  const ni = (await call(N.t, "POST", `calendars/${n1}/invite`, { email: "rm@test.com" }, H(N, n1))).data.token;
  await db.query("INSERT INTO saved_backups (stamp, csv, json, counts, calendar_id) VALUES ('s','c','{}','{}',$1)", [n1]); const nb = await one(`SELECT id FROM saved_backups WHERE calendar_id = ${n1}`);
  // 两个人都连了（假的）Google；每个日历都有一个还没有 emoji 的旧成员 → 会触发 GET 的内部写入
  for (const [u, c, g] of [[N.id, n1, "n@g.com"], [M.id, m1, "m@g.com"]]) { await db.query("INSERT INTO google_links (user_id, gmail, refresh_token, calendar_id, app_calendar_id) VALUES ($1,$2,'rt',$2,$3)", [u, g, c]); await db.query("INSERT INTO google_calendars (user_id, calendar_id, name, enabled) VALUES ($1,'gone@g','old',true)", [u]); }
  for (const c of [n1, n2, m1]) await db.query("INSERT INTO members (name, color, emoji, calendar_id) VALUES ('old','#000000','',$1)", [c]);
  await db.query("UPDATE users SET last_calendar_id = $1 WHERE id = $2", [n2, N.id]);
  Deno.env.set("GOOGLE_CLIENT_ID", "x"); Deno.env.set("GOOGLE_CLIENT_SECRET", "x");
  const real = globalThis.fetch; globalThis.fetch = (async (i: any) => { const u = String(i?.url || i); if (u.includes("/token")) return Response.json({ access_token: "x", expires_in: 3600 }); if (u.includes("calendarList")) return Response.json({ items: [{ id: "n@g.com", summary: "main", primary: true, accessRole: "owner" }, { id: "new@g", summary: "new", accessRole: "owner" }] }); return Response.json({}, { status: 200 }); }) as any;
  const GETS = ["auth/me", "config", "events", `events?q=n`, `events/${ne}`, `photos/${np}/file`, `photos/${np}/comments`, "push/key", `files/${nf}`, "dashboard", "calendars", `calendars/${n1}/people`, `calendars/${n1}/invites`, `join/${ni}`, "trash", `trash/${nt}`, "admin/backup/info", `admin/backup/saved/${nb}`, "admin/backup", "admin/storage", "people", "admin-request", "notifications", "activity/unread", `activity/${na}/events`, "activity", "members", "google/calendars", "admin/requests", "admin/list", "settings"];
  // 每个 GET 前后逐列比较：改到的列一定要属于 N 或日历 n1
  const rows = async () => { const o = new Map<string, any>(); for (const x of tables) for (const y of (await db.query(`SELECT to_jsonb(r) j FROM "${x}" r`)).rows) o.set(`${x}|${JSON.stringify(x === "google_calendars" ? [y.j.user_id, y.j.calendar_id] : y.j.id ?? y.j.key ?? y.j.user_id ?? y.j)}`, y.j); return o; };
  const wrote: string[] = [], leak: string[] = [], bads: string[] = []; const f0 = files();
  for (const g of GETS) {
    const [me_, cal_] = g.startsWith("join/") ? [M, m1] : [N, n1]; // join：由被邀请的 M 打开
    const b4 = await rows(), z = await call(me_.t, "GET", g, undefined, hdr(me_, cal_)); if (z.status !== 200) bads.push(`${g} ${z.status}`);
    const af = await rows();
    for (const k of new Set([...b4.keys(), ...af.keys()])) { const p = b4.get(k), q = af.get(k); if (JSON.stringify(p) === JSON.stringify(q)) continue; const [tb] = k.split("|"), w = q || p; wrote.push(`${g.startsWith("join/") ? "join/:token" : g} → ${tb}`);
      const mine = tb === "users" ? w.id === me_.id && Object.keys(q).every((c) => c === "last_calendar_id" || JSON.stringify(p[c]) === JSON.stringify(q[c])) && q.last_calendar_id === cal_ : tb === "kv" ? w.key === "app" : tb === "members" ? w.calendar_id === n1 : ["google_calendars", "google_links"].includes(tb) ? w.user_id === N.id : false; if (!mine) leak.push(`${g} → ${k}`); }
  }
  globalThis.fetch = real; Deno.env.delete("GOOGLE_CLIENT_ID"); Deno.env.delete("GOOGLE_CLIENT_SECRET");
  console.log("   GET 的内部写入：", [...new Set(wrote)].join("；"));
  check(`${GETS.length} 个 GET 全部回 200`, !bads.length, bads);
  check("GET 的内部写入只动自己的帐号、这个日历；照片档案没有变", !leak.length && files() === f0 && wrote.length >= 3 && wrote.some((x) => x.startsWith("google/calendars")), [leak, wrote]);
  // 别人的编号 → 看不到，也不写
  s0 = await snap(); bad = [];
  for (const g of [`events/${ne}`, `photos/${np}/file`, `photos/${np}/comments`, `files/${nf}`, `calendars/${n1}/people`, `calendars/${n1}/invites`, `trash/${nt}`, `admin/backup/saved/${nb}`]) { const z = await call(M.t, "GET", g, undefined, hdr(M, m1)); if (![403, 404].includes(z.status)) bad.push(`${g} ${z.status}`); }
  check("别人日历的编号 → 403 / 404，0 写入", !bad.length && !diff(s0, await snap()).length, bad);
  // 指定了不在里面的日历 → 新网页 403，不会改读自己的另一个
  bad = []; for (const g of ["events", "config", "people", "members", "trash", "dashboard", "activity", "activity/unread", "google/calendars", "admin/backup", "settings"]) { const z = await call(N.t, "GET", g, undefined, hdr(N, m1)); if (z.status !== 403) bad.push(`${g} ${z.status}`); }
  check("读不在里面的日历 → 403，不会改读另一个日历，0 写入", !bad.length && !diff(s0, await snap()).length, bad);
  check("帐号、日历清单、通知照样可以读", (await Promise.all(["auth/me", "calendars", "notifications"].map((g) => call(N.t, "GET", g, undefined, hdr(N, m1))))).every((z) => z.status === 200));
}

// ---------- CORS ----------
const cors = (h: Headers) => h.get("access-control-allow-origin") === "*" && ["x-client", "x-op-user", "x-cal-strict", "x-op-key"].every((k) => (h.get("access-control-allow-headers") || "").split(", ").includes(k));
const pre = await handle(new Request("http://localhost/api/events", { method: "OPTIONS", headers: { origin: "https://tris35.github.io", "access-control-request-method": "POST", "access-control-request-headers": "x-client,x-op-user,x-cal-strict,x-op-key" } }));
check("OPTIONS 允许 4 个新标头", pre.ok && cors(pre.headers), [...pre.headers]);
const errs = [await call(A.t, "POST", "events", {}), await call("x.y", "GET", "events"), await call(A.t, "POST", "events", ev("x"), H(A, cb)), await call(B.t, "GET", "events", undefined, H(A)), await call(A.t, "GET", "nope")];
check("503 / 401 / 403 / 409 / 404 的回应也有 CORS 标头", errs.map((x) => x.status).join() === "503,401,403,409,404" && errs.every((x) => cors(x.headers)), errs.map((x) => x.status));

// ---------- 资料库连不上 ----------
check("连线类错误算「资料库连不上」，资料错误不算", ["ECONNREFUSED", "ECONNRESET", "57P01", "57P03", "53300", "08006"].every((code) => isDbDown({ code })) && isDbDown(new Error("Connection terminated unexpectedly")) && !isDbDown({ code: "23505" }) && !isDbDown(new Error("请输入名字")));
await db.end();
const out = await new Deno.Command(Deno.execPath(), { args: ["eval", "--config", "supabase/functions/api/deno.json", `const { handle } = await import("${new URL("../supabase/functions/api/index.ts", import.meta.url)}"); const p = btoa(JSON.stringify({ u: 1, t: 1 })); const r = await handle(new Request("http://x/api/events", { method: "POST", headers: { "x-client": "2", authorization: "Bearer " + p + ".x" }, body: "{}" })); console.log("STATUS " + r.status); Deno.exit(0);`], env: { TEST_DB_URL: "postgres://x@127.0.0.1:1/x" }, stderr: "null" }).output();
const txt = new TextDecoder().decode(out.stdout);
check("资料库真的连不上 → 503（以前是 400，网页会丢掉离线修改）", txt.includes("STATUS 503"), txt);
console.log(fails ? `❌ ${fails} 项没通过` : "✅ 全部通过"); Deno.exit(fails ? 1 : 0);
