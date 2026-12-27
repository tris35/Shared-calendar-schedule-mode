// Google 同步只用主日历：取消勾选 / 日历不见了 → App 的活动全部保留，每个活动在主日历都有一个；其他日历完全不动。
// 也测：sync-all 遇到 Rate Limit 会等一下再试；从 Google 删不掉的会自动再试，读取时不会被读回 App。
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/main-calendar.test.ts
import pg from "pg";
const PORT = 9102;
const MAIN = "main@x.com", OTHER = "other-cal", GONE = "gone-cal";
// ---------- 假的 Google 日历：每个日历一组活动 ----------
const cals = new Map<string, Map<string, any>>([[MAIN, new Map()], [OTHER, new Map()], [GONE, new Map()]]);
const writes: string[] = [];
let etag = 1, rateLimit = 0, failDeletes = 0, failList = 0, failWrites = 0;
const ev = (id: string, title: string, start: string) => ({ id, etag: `"e${etag++}"`, status: "confirmed", summary: title, start: { dateTime: start }, end: { dateTime: new Date(Date.parse(start) + 3600_000).toISOString() } });
const server = Deno.serve({ port: PORT, onListen() {} }, async (req) => {
  const u = new URL(req.url), p = decodeURIComponent(u.pathname);
  if (p === "/token") return Response.json({ access_token: "fake", expires_in: 3600 });
  if (p.endsWith("/watch") || p.includes("/channels/stop")) return Response.json({ id: "w", resourceId: "r", expiration: String(Date.now() + 86400_000) });
  if (p === "/calendar/v3/users/me/calendarList" && failList > 0) { failList--; return Response.json({ error: { message: "Backend Error" } }, { status: 503 }); }
  if (p === "/calendar/v3/users/me/calendarList") return Response.json({ items: [...cals.keys()].map((id) => ({ id, summary: id, accessRole: "owner", primary: id === MAIN })) });
  const m = p.match(/^\/calendar\/v3\/calendars\/([^/]+)(?:\/events(?:\/([^/]+))?)?$/);
  if (!m) return Response.json({});
  const [, cal, gid] = m; const store = cals.get(cal);
  if (req.method !== "GET") {
    writes.push(`${req.method} ${cal}${gid ? "/" + gid : ""}`);
    if (failWrites > 0) { failWrites--; return Response.json({ error: { message: "Backend Error" } }, { status: 503 }); }
    if (rateLimit > 0) { rateLimit--; return Response.json({ error: { message: "Rate Limit Exceeded" } }, { status: 403 }); }
  }
  if (!store) return Response.json({ error: { message: "Not Found" } }, { status: 404 });
  if (!p.includes("/events")) return Response.json({ id: cal });
  if (req.method === "GET" && !gid) return Response.json({ items: [...store.values()] });
  if (req.method === "GET") return store.has(gid) ? Response.json(store.get(gid)) : Response.json({}, { status: 404 });
  if (req.method === "DELETE") {
    if (failDeletes > 0) { failDeletes--; return Response.json({ error: { message: "Backend Error" } }, { status: 500 }); }
    return store.delete(gid) ? new Response(null, { status: 204 }) : Response.json({}, { status: 404 });
  }
  const b: any = await req.json().catch(() => ({}));
  if (req.method === "PATCH") { if (!store.has(gid)) return Response.json({}, { status: 404 }); const n = { ...store.get(gid), ...b, etag: `"e${etag++}"` }; store.set(gid, n); return Response.json(n); }
  if (req.method === "POST") { if (store.has(b.id)) return Response.json({}, { status: 409 }); const n = { ...b, status: "confirmed", etag: `"e${etag++}"` }; store.set(b.id, n); return Response.json(n); }
  return Response.json({});
});
for (const [k, v] of Object.entries({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_URL: `http://localhost:${PORT}/token`, GOOGLE_API_BASE: `http://localhost:${PORT}`, API_BASE: "http://localhost:8081" })) Deno.env.set(k, v);

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars RESTART IDENTITY CASCADE");
await db.query("DELETE FROM google_pending_deletes");
await db.query("INSERT INTO users (email, name, password_hash) VALUES ('a@x.com','A','x')");
await db.query("INSERT INTO calendars (name, owner_id) VALUES ('A', 1)");
await db.query("INSERT INTO google_links (user_id, gmail, refresh_token, calendar_id, app_calendar_id) VALUES (1,$1,'rt',$1,1)", [MAIN]);
for (const c of [MAIN, OTHER, GONE]) await db.query("INSERT INTO google_calendars (user_id, calendar_id, name, enabled) VALUES (1,$1,$1,TRUE)", [c]);
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString();
const add = async (title: string, n: number) => (await db.query("INSERT INTO events (title, start, \"end\", calendar_id) VALUES ($1, $2, $3, 1) RETURNING id", [title, day(n), new Date(Date.parse(day(n)) + 3600_000).toISOString()])).rows[0].id as number;
const map = (id: number, gid: string, cal: string) => db.query("INSERT INTO event_google (event_id, user_id, google_event_id, calendar_id, etag) VALUES ($1,1,$2,$3,$4)", [id, gid, cal, cals.get(cal)?.get(gid)?.etag ?? null]);
// App 活动：主日历 1 个、另一个日历 2 个（+1 个双胞胎）、会不见的日历 1 个、还没同步过 1 个、照片 + 留言
const e1 = await add("主日历的", 2); cals.get(MAIN)!.set("g1", ev("g1", "主日历的", day(2))); await map(e1, "g1", MAIN);
const e2 = await add("拍摄 A", 3); cals.get(OTHER)!.set("o1", ev("o1", "拍摄 A", day(3))); await map(e2, "o1", OTHER);
const e3 = await add("拍摄 B", 4); cals.get(OTHER)!.set("o2", ev("o2", "拍摄 B", day(4))); await map(e3, "o2", OTHER);
cals.get(OTHER)!.set("o3", ev("o3", "主日历的", day(2))); await db.query("INSERT INTO google_twins (user_id, calendar_id, google_event_id, event_id) VALUES (1,$1,'o3',$2)", [OTHER, e1]);
const e4 = await add("还没同步", 5);
const e5 = await add("会不见的日历", 6); cals.get(GONE)!.set("x1", ev("x1", "会不见的日历", day(6))); await map(e5, "x1", GONE);
const e7 = await add("连在别的日历、上次失败", 7); cals.get(GONE)!.set("x2", ev("x2", "连在别的日历、上次失败", day(7)));
await db.query("INSERT INTO event_google (event_id, user_id, google_event_id, calendar_id, error) VALUES ($1,1,'x2',$2,'Quota exceeded')", [e7, GONE]);
const goneBefore = JSON.stringify([...cals.get(GONE)!.entries()]);
await db.query("INSERT INTO comments (event_id, body) VALUES ($1, '留言')", [e2]).catch(() => db.query("INSERT INTO comments (event_id, text) VALUES ($1, '留言')", [e2]));
const otherBefore = JSON.stringify([...cals.get(OTHER)!.entries()]);

const g = await import("../supabase/functions/api/lib/gcal.mts");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)}`); if (!ok) fails++; };
const appCount = async () => Number((await db.query("SELECT COUNT(*) FROM events WHERE deleted_at IS NULL")).rows[0].count);
const inMainForAll = async () => {
  const rows = (await db.query("SELECT e.id, eg.google_event_id, eg.calendar_id FROM events e LEFT JOIN event_google eg ON eg.event_id = e.id AND eg.user_id = 1 AND eg.error IS NULL WHERE e.deleted_at IS NULL ORDER BY e.id")).rows;
  return rows.filter((r: any) => r.calendar_id !== MAIN || !cals.get(MAIN)!.has(r.google_event_id)).map((r: any) => r.id);
};

// 1. 取消勾选另一个日历：App 活动一个都不少，那个日历只拿掉对应和双胞胎，Google 上不动
const before = await appCount();
const r1: any = await g.setCalendarEnabled(1, OTHER, false);
check("untick: App event count unchanged", await appCount() === before, await appCount());
check("untick: the 2 events from that calendar lost their link", JSON.stringify([...r1.unlinked].sort()) === JSON.stringify([e2, e3].sort()), r1.unlinked);
check("untick: no links / twins left for that calendar", Number((await db.query("SELECT (SELECT COUNT(*) FROM event_google WHERE calendar_id=$1) + (SELECT COUNT(*) FROM google_twins WHERE calendar_id=$1) n", [OTHER])).rows[0].n) === 0);
check("untick: comment kept", Number((await db.query("SELECT COUNT(*) FROM comments WHERE event_id=$1", [e2])).rows[0].count) === 1);
check("untick: nothing written to that Google calendar", !writes.some((w) => w.includes(OTHER)) && JSON.stringify([...cals.get(OTHER)!.entries()]) === otherBefore, writes);

// 2. sync-all：今天到 2029-12-31 没有对应的 → 写进主日历；遇到 Rate Limit 等一下再试
rateLimit = 6; // 前 6 次写入都说「太多请求」
const r2: any = await g.syncAll(1, "http://site", { gapMs: 0, waitMs: 200, deadline: Date.now() + 60_000 });
check("sync-all: finished (rate limit waited and retried)", r2.done === true && r2.failed === 0, r2);
check("sync-all: range is today to 2029-12-31", r2.to === "2029-12-31", r2);
check("every App event (except the 2 still linked to another synced calendar) has one in the main calendar", JSON.stringify(await inMainForAll()) === JSON.stringify([e5, e7]), await inMainForAll());
check("sync-all: never writes to another calendar that is still ticked", !writes.some((w) => w.includes(GONE)) && JSON.stringify([...cals.get(GONE)!.entries()]) === goneBefore, writes.filter((w) => w.includes(GONE)));
const r2e: any = await g.syncEvent(e5, "http://site", 1);
check("App edit of an event linked to another calendar: that calendar not written", r2e.ok !== false && !writes.some((w) => w.includes(GONE)), r2e);
check("sync-all: still nothing written to the unticked calendar", !writes.some((w) => w.includes(OTHER)), writes);
check("App event count still unchanged", await appCount() === before, await appCount());
const r2b: any = await g.syncAll(1, "http://site", { gapMs: 0 });
check("sync-all again: nothing left to do", r2b.total === 0 && r2b.done, r2b);

// 3. 日历在 Google 不见了：App 活动保留，写进主日历
cals.delete(GONE); writes.length = 0;

const r3: any = await g.pullFromGoogle(1, "http://site", { minSeconds: 0, deadline: Date.now() + 20_000 });
check("calendar gone: pull ok", r3.ok !== false, r3);
check("calendar gone: App event kept", Number((await db.query("SELECT COUNT(*) FROM events WHERE id=$1 AND deleted_at IS NULL", [e5])).rows[0].count) === 1);
check("calendar gone: App event count unchanged", await appCount() === before, await appCount());
check("calendar gone: event now in the main calendar", (await inMainForAll()).length === 0, await inMainForAll());

// 4. 从 Google 删不掉 → 记着自动再试；读取 Google 时不会被读回 App
const mp = (await db.query("SELECT user_id, google_event_id, calendar_id FROM event_google WHERE event_id=$1", [e1])).rows;
await db.query("UPDATE events SET deleted_at = NOW() WHERE id=$1", [e1]); await db.query("DELETE FROM event_google WHERE event_id=$1", [e1]);
failDeletes = 1;
await g.deleteGoogleEvents(mp);
check("delete failed: kept to retry", Number((await db.query("SELECT COUNT(*) FROM google_pending_deletes")).rows[0].count) === 1);
check("delete failed: still on Google", cals.get(MAIN)!.has(mp[0].google_event_id));
await db.query("UPDATE google_calendars SET sync_token = NULL"); await db.query("UPDATE google_links SET pull_lease = NULL, last_pull_at = NULL");
await g.pullFromGoogle(1, "http://site", { minSeconds: 0, deadline: Date.now() + 20_000 });
check("pull: deleted event not read back into the App", Number((await db.query("SELECT COUNT(*) FROM events WHERE title='主日历的' AND deleted_at IS NULL")).rows[0].count) === 0);
const n4 = await g.retryPendingDeletes(1);
check("retry: deleted from Google", n4 === 1 && !cals.get(MAIN)!.has(mp[0].google_event_id), n4);
check("retry: nothing left waiting", Number((await db.query("SELECT COUNT(*) FROM google_pending_deletes")).rows[0].count) === 0);
check("unticked calendar never changed", JSON.stringify([...cals.get(OTHER)!.entries()]) === otherBefore);

// 5. Google 暂时出错：连续失败 3 次才通知；之后同步成功 → 通知自动删掉；单一活动暂时出错不通知
const notes = async () => Number((await db.query("SELECT COUNT(*) FROM notifications WHERE kind='sync_error'")).rows[0].count);
await db.query("DELETE FROM notifications");
const pull = async () => { await db.query("UPDATE google_links SET pull_lease = NULL, last_pull_at = NULL"); return g.pullFromGoogle(1, "http://site", { minSeconds: 0, deadline: Date.now() + 20_000 }); };
failList = 2; await pull(); await pull();
check("Google error 2 times in a row: no notification", await notes() === 0, await notes());
failList = 1; await pull();
check("Google error 3 times in a row: notification", await notes() === 1, await notes());
const ok5: any = await pull();
check("next sync works: notification deleted", ok5.ok !== false && await notes() === 0, await notes());
failList = 1; await pull();
check("after a success the count starts again: 1 error, no notification", await notes() === 0, await notes());
await pull();
failWrites = 1; const w5: any = await g.syncEvent(e4, "http://site", 1);
check("one event hits a temporary Google error: no notification", w5.ok === false && await notes() === 0, { w5, n: await notes() });
await db.query("INSERT INTO notifications (user_id, kind, body, ref) VALUES (1, 'sync_error', 'x', $1)", [`sync:1:ev:${e4}`]);
const w6: any = await g.syncEvent(e4, "http://site", 1);
check("that event syncs later: its notification deleted", w6.ok !== false && await notes() === 0, { w6, n: await notes() });
check("still every App event kept", await appCount() === before - 1, await appCount());

await db.end(); await server.shutdown();
if (fails) { console.log(`❌ ${fails} failed`); Deno.exit(1); }
console.log("✅ all passed");
Deno.exit(0);
