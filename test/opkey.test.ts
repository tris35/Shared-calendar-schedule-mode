// 防止重复新增：同一个编号（x-op-key）的修改只做一次；失败的可以再送；别人的编号不互相影响；24 小时后清掉
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/opkey.test.ts
import pg from "pg";
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "", MAIL_TEST: "1" })) Deno.env.set(k, v);
Deno.env.set("LOCAL_PHOTO_DIR", await Deno.makeTempDir());
const { handle } = await import("../supabase/functions/api/index.ts");
const dbm = await import("../supabase/functions/api/lib/db.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, op_keys RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 300)}`); if (!ok) fails++; };
async function call(u: any, method: string, path: string, body?: unknown, key?: string) {
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { "content-type": "application/json", "x-lang": "zh", "x-client": "2", ...(u ? { authorization: `Bearer ${u.t}`, "x-op-user": String(u.id), ...(u.cal ? { "x-cal": String(u.cal), "x-cal-strict": method === "GET" || path.startsWith("calendars") || path.startsWith("auth") ? "0" : "1" } : {}) } : {}), ...(key ? { "x-op-key": key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, replay: res.headers.get("x-op-replay"), data: await res.json().catch(() => ({})) };
}
async function mk(email: string) {
  const r = await call(null, "POST", "auth/signup", { email, name: email.slice(0, 3), password: "abc123!x" });
  const u: any = { t: r.data.token, id: r.data.user.id };
  u.cal = (await call(u, "POST", "calendars", { name: "Cal " + email })).data.id;
  await call(u, "PATCH", "auth/me", { onboarded: true });
  return u;
}
const count = async (cal: number, title: string) => Number((await db.query("SELECT count(*) FROM events WHERE calendar_id = $1 AND title = $2 AND deleted_at IS NULL", [cal, title])).rows[0].count);
const ev = (title: string) => ({ title, all_day: false, start: "2027-02-01T02:00:00.000Z", end: "2027-02-01T03:00:00.000Z", reminders: [] });

const A = await mk("amy@test.com"), B = await mk("ben@test.com");

// 1. 同一个编号送两次 → 只有一个活动，第二次回覆一样
let r1 = await call(A, "POST", "events", ev("选片 Amy"), "k-aaaaaaaa-1");
let r2 = await call(A, "POST", "events", ev("选片 Amy"), "k-aaaaaaaa-1");
check("First send creates the event", r1.status === 200 && !!r1.data.id, r1);
check("Same number again → no second event", (await count(A.cal, "选片 Amy")) === 1);
check("…and the same answer (same id), marked as replay", r2.status === 200 && r2.data.id === r1.data.id && r2.replay === "1", r2);

// 2. 不同编号 → 两个（真的新增两次）
await call(A, "POST", "events", ev("选片 Bob"), "k-aaaaaaaa-2");
await call(A, "POST", "events", ev("选片 Bob"), "k-aaaaaaaa-3");
check("Different numbers → two events", (await count(A.cal, "选片 Bob")) === 2);

// 3. 没有编号 → 照旧
await call(A, "POST", "events", ev("No key")); await call(A, "POST", "events", ev("No key"));
check("No number → works as before", (await count(A.cal, "No key")) === 2);

// 4. 别人用一样的编号 → 互不影响
const rb = await call(B, "POST", "events", ev("选片 Ben"), "k-aaaaaaaa-1");
check("Another user with the same number → their own event", rb.status === 200 && rb.data.id !== r1.data.id && (await count(B.cal, "选片 Ben")) === 1, rb);

// 5. 失败的不记住 → 改好再送同一个编号可以成功
const bad = await call(A, "POST", "events", { ...ev("Bad"), end: "2027-02-01T01:00:00.000Z" }, "k-aaaaaaaa-4");
const good = await call(A, "POST", "events", ev("Fixed"), "k-aaaaaaaa-4");
check("Failed send is not remembered; retry with the same number works", bad.status >= 400 && good.status === 200 && (await count(A.cal, "Fixed")) === 1, [bad, good]);

// 6. 修改 / 删除也一样只做一次
const id = r1.data.id;
await call(A, "DELETE", `events/${id}`, undefined, "k-aaaaaaaa-5");
const d2 = await call(A, "DELETE", `events/${id}`, undefined, "k-aaaaaaaa-5");
check("Delete sent twice with the same number → same answer", d2.status === 200 && d2.replay === "1", d2);

// 7. 正在处理中 → 请稍后（不会做第二次）；卡住超过 2 分钟 → 可以再做
await db.query("INSERT INTO op_keys (user_id, key) VALUES ($1, 'k-busy-0001')", [A.id]);
const busy = await call(A, "POST", "events", ev("Busy"), "k-busy-0001");
check("Still running → 503 'try later', nothing made", busy.status === 503 && busy.data.code === "op_busy" && (await count(A.cal, "Busy")) === 0, busy);
await db.query("UPDATE op_keys SET created_at = now() - interval '3 minutes' WHERE key = 'k-busy-0001'");
const after = await call(A, "POST", "events", ev("Busy"), "k-busy-0001");
check("Stuck over 2 minutes → done once", after.status === 200 && (await count(A.cal, "Busy")) === 1, after);

// 8. 没登录 → 401，不记编号
const nl = await call(null, "POST", "events", ev("x"), "k-nologin-1");
check("Not logged in → 401, nothing saved", nl.status === 401 && Number((await db.query("SELECT count(*) FROM op_keys WHERE key = 'k-nologin-1'")).rows[0].count) === 0, nl);

// 9. 24 小时后清掉
await db.query("UPDATE op_keys SET created_at = now() - interval '25 hours' WHERE key = 'k-aaaaaaaa-2'");
await dbm.cleanOpKeys();
check("Older than 24 hours → removed", Number((await db.query("SELECT count(*) FROM op_keys WHERE key = 'k-aaaaaaaa-2'")).rows[0].count) === 0);

await db.end();
console.log(fails ? `❌ ${fails} 项没通过` : "✅ 全部通过");
if (fails) Deno.exit(1);
Deno.exit(0);
