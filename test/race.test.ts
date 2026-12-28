// PR3：同时操作时的保护（本机测试，用假的 Google；不连真的 Google、不连 Production）
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/race.test.ts
import pg from "pg";
const PORT = 8799;
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "", MAIL_TEST: "1",
  GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_URL: `http://localhost:${PORT}/token`, GOOGLE_API_BASE: `http://localhost:${PORT}`,
  GOOGLE_REVOKE_URL: `http://localhost:${PORT}/revoke`, GOOGLE_PEOPLE_API_BASE: `http://localhost:${PORT}` })) Deno.env.set(k, v);
Deno.env.set("LOCAL_PHOTO_DIR", await Deno.makeTempDir());

// ---------- 假的 Google ----------
const emailOf = new Map<string, string>();          // code → 选的 Gmail
const gate = new Map<string, Promise<void>>();       // code → 换 token 前要等
const revokeCalls: string[] = [];                    // 收到的撤销（token）
let revokeAnswer: (t: string) => Response = () => new Response("{}", { status: 200 });
const b64u = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const server = Deno.serve({ port: PORT, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/token") {
    const f = new URLSearchParams(await req.text());
    const code = f.get("code") || "";
    if (gate.has(code)) await gate.get(code);
    if (code.startsWith("bad")) return Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ access_token: "at-" + code, refresh_token: "rt-" + code, expires_in: 3600, scope: "openid email https://www.googleapis.com/auth/calendar",
      id_token: `x.${b64u({ email: emailOf.get(code) })}.y` });
  }
  if (u.pathname === "/revoke") { const t = new URLSearchParams(await req.text()).get("token") || ""; revokeCalls.push(t); return revokeAnswer(t); }
  return Response.json({ items: [] });
});

const { handle } = await import("../supabase/functions/api/index.ts");
const dbm = await import("../supabase/functions/api/lib/db.mts");
const rv = await import("../supabase/functions/api/lib/revoke.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, op_keys, google_links, google_revoke_outbox, google_oauth_attempts, google_oauth_state RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 400)}`); if (!ok) fails++; };
const one = async (sqlText: string, p: any[] = []) => (await db.query(sqlText, p)).rows;
async function call(u: any, method: string, path: string, body?: unknown, cal?: number) {
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { "content-type": "application/json", "x-lang": "zh", "x-client": "2",
      ...(u ? { authorization: `Bearer ${u.t}`, "x-op-user": String(u.id), ...((cal ?? u.cal) ? { "x-cal": String(cal ?? u.cal) } : {}) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function mk(email: string, withCal = true) {
  const r = await call(null, "POST", "auth/signup", { email, name: email.split("@")[0], password: "abc123!x" });
  const u: any = { t: r.data.token, id: r.data.user.id, email };
  if (withCal) { u.cal = (await call(u, "POST", "calendars", { name: "Cal " + email })).data.id; await call(u, "PATCH", "auth/me", { onboarded: true }); }
  return u;
}
/** 按「连接 Google 日历」→ 回 state */
async function connect(u: any, gmail: string) {
  const r = await call(u, "POST", "google/connect", { gmail });
  return new URL(r.data.url).searchParams.get("state") || "";
}
async function callback(state: string, code: string, gmail: string) {
  emailOf.set(code, gmail);
  const res = await handle(new Request(`http://localhost/api/google/callback?code=${code}&state=${encodeURIComponent(state)}`));
  const loc = res.headers.get("location") || "";
  return { ok: loc.includes("google=ok"), loc: decodeURIComponent(loc) };
}
const hold = (code: string) => { let open!: () => void; gate.set(code, new Promise<void>((r) => (open = r))); return () => { open(); gate.delete(code); }; };
const link = async (uid: number) => (await one("SELECT * FROM google_links WHERE user_id = $1", [uid]))[0];
const outbox = () => one("SELECT id, gmail_lc, source, status, result, attempts, token_enc IS NOT NULL AS has_token FROM google_revoke_outbox ORDER BY id");
const fp = (t: string) => rv.tokenFingerprint(t);
const queued = async (t: string) => (await one("SELECT * FROM google_revoke_outbox WHERE token_fp = $1", [await fp(t)]))[0];
const attempt = async (state: string) => (await one("SELECT status FROM google_oauth_attempts WHERE id = $1", [Number(state.split(".")[4])]))[0]?.status;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => Promise<boolean>, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await wait(20); } return false; };
const settle = () => wait(300); // 等背景工作（Google 同步）跑完

console.log("===== 交易 helper =====");
let err = "";
try { await dbm.tx(async () => { await dbm.tx(async () => 1); }); } catch (e: any) { err = e.message; }
check("交易里不能再开交易", err.includes("交易里不可以再开交易"), err);
err = "";
try { await dbm.tx(async () => { await rv.processRevokes(); }); } catch (e: any) { err = e.message; }
check("交易里不能连网络（撤销 worker）", err.includes("交易里不可以连网络"), err);
err = "";
try { await dbm.tx(async () => { await (await import("../supabase/functions/api/lib/mail.mts")).sendMail("a@b.c", "x", "y"); }); } catch (e: any) { err = e.message; }
check("交易里不能寄信", err.includes("交易里不可以连网络"), err);
const T = await mk("tx@test.com");
try { await dbm.tx(async () => { await dbm.logActivity(T.cal, T.id, "x_test", null, null); throw new Error("boom"); }); } catch {}
check("交易失败 → 交易里写的全部复原", (await one("SELECT 1 FROM activity WHERE action = 'x_test'")).length === 0);

console.log("===== 1. 回调先完成，再中断 =====");
const A = await mk("amy@test.com");
let st = await connect(A, "amy.g@gmail.com");
let cb = await callback(st, "c1", "amy.g@gmail.com");
await settle();
check("连结存好了", cb.ok && (await link(A.id))?.gmail === "amy.g@gmail.com", cb.loc);
check("这一次连接 = committed", (await attempt(st)) === "committed");
await call(A, "POST", "google/disconnect");
check("中断后：连结没了", !(await link(A.id)));
let q = await queued("rt-c1");
check("中断后：旧 token 排进撤销（disconnect）", q?.source === "disconnect" && q?.status === "pending", q);

console.log("===== 2. 中断先完成，再回调 =====");
st = await connect(A, "amy.g@gmail.com");
await call(A, "POST", "google/disconnect");
cb = await callback(st, "c2", "amy.g@gmail.com");
check("回调不能把连结存回来", !cb.ok && !(await link(A.id)), cb.loc);
check("没有去换 token（不会产生新授权）", !(await queued("rt-c2")) && (await attempt(st)) === "expired");

console.log("===== 2b. 换 token 的时候被中断 =====");
st = await connect(A, "amy.g@gmail.com");
let open = hold("c3");
let p = callback(st, "c3", "amy.g@gmail.com");
await wait(150);
await call(A, "POST", "google/disconnect");
open(); cb = await p;
check("回调不能把连结存回来", !cb.ok && !(await link(A.id)), cb.loc);
q = await queued("rt-c3");
check("拿到的 token 排进撤销（late_result），这一次 = late_result_queued", q?.source === "late_result" && (await attempt(st)) === "late_result_queued", q);

console.log("===== 3. 换 token 的时候过期（又按了一次连接）=====");
const B = await mk("ben@test.com");
const st1 = await connect(B, "ben.g@gmail.com");
open = hold("c4");
p = callback(st1, "c4", "ben.g@gmail.com");
await wait(150);
const st2 = await connect(B, "ben.g@gmail.com"); // 新的一次 → 旧的失效
open(); cb = await p;
check("旧的回调没有存连结", !cb.ok && !(await link(B.id)), cb.loc);
check("旧的拿到的 token 排进撤销", (await queued("rt-c4"))?.source === "late_result");
cb = await callback(st2, "c5", "ben.g@gmail.com");
await settle();
check("新的一次可以连上", cb.ok && (await link(B.id))?.refresh_token === "rt-c5", cb.loc);

console.log("===== 4. 两个回调同时跑 =====");
const C = await mk("cat@test.com");
const s1 = await connect(C, "cat.g@gmail.com");
const o1 = hold("c6"), o2 = hold("c7");
const p1 = callback(s1, "c6", "cat.g@gmail.com"); // 旧的已经在换 token
await wait(100);
const s2 = await connect(C, "cat.g@gmail.com");
const p2 = callback(s2, "c7", "cat.g@gmail.com");
await wait(150);
o2(); const r2 = await p2; // 新的先完成
o1(); const r1 = await p1; // 旧的后完成
await settle();
check("新的存好；旧的不能盖掉新的", r2.ok && !r1.ok && (await link(C.id))?.refresh_token === "rt-c7", { r1, r2 });
check("旧的 token 排进撤销", (await queued("rt-c6"))?.source === "late_result");
// 同时放开（真的同时）
const D = await mk("dan@test.com");
const s3 = await connect(D, "dan.g@gmail.com"), s4 = await connect(D, "dan.g@gmail.com");
const [ra, rb] = await Promise.all([callback(s3, "c8", "dan.g@gmail.com"), callback(s4, "c9", "dan.g@gmail.com")]);
await settle();
check("同时：只有最新的一次存进去", !ra.ok && rb.ok && (await link(D.id))?.refresh_token === "rt-c9", { ra, rb });

console.log("===== 9. 不同帐号连同一个 Gmail =====");
const E = await mk("eve@test.com");
const se = await connect(E, "amy.g@gmail.com");
cb = await callback(se, "c10", "amy.g@gmail.com");
await settle();
check("Amy 没有连结时 Eve 可以连", cb.ok);
const F = await mk("fay@test.com");
let r = await call(F, "POST", "google/connect", { gmail: "amy.g@gmail.com" });
check("Fay 连同一个 Gmail → 409，Eve 的连结不变", r.status === 409 && (await link(E.id))?.refresh_token === "rt-c10", r);
// Fay 用别的 Gmail 开始，但在 Google 选了 Eve 的 Gmail
const sf = await connect(F, "fay.g@gmail.com");
cb = await callback(sf, "c11", "amy.g@gmail.com");
check("选错帐号 → 不存，token 排进撤销（wrong_account）", !cb.ok && !(await link(F.id)) && (await queued("rt-c11"))?.source === "wrong_account", cb.loc);
r = await call(F, "GET", "auth/me");
check("帐号隔离：Fay 看不到 Eve 的连结", r.status === 200 && !r.data.google, r.data.google);
r = await call(E, "GET", "auth/me");
check("Eve 自己看得到", r.data.google?.gmail === "amy.g@gmail.com", r.data.google);
revokeCalls.length = 0;
await db.query("UPDATE google_revoke_outbox SET next_try_at = now() - interval '1 minute' WHERE status = 'pending'");
await rv.processRevokes({ limit: 50 });
q = await queued("rt-c11");
check("同一个 Gmail 还有连结 → 不撤销（不然 Eve 的也会被撤销），记 in_use", q?.status === "done" && q?.result === "in_use" && !revokeCalls.includes("rt-c11"), q);
check("Eve 的连结还在", !!(await link(E.id)));

console.log("===== 8. 同一个 token 排两次 =====");
await db.query("TRUNCATE google_revoke_outbox");
check("第一次 → 新增", await rv.enqueueRevoke("tok-dup", "x@gmail.com", "test"));
check("第二次 → 不新增", !(await rv.enqueueRevoke("tok-dup", "x@gmail.com", "test")));
check("只有一笔，token 有加密（不是明文）", (await one("SELECT count(*)::int n FROM google_revoke_outbox"))[0].n === 1 &&
  !(await one("SELECT token_enc FROM google_revoke_outbox"))[0].token_enc.includes("tok-dup"));

console.log("===== 5. 两个 worker 同时领 =====");
await db.query("TRUNCATE google_revoke_outbox");
for (let i = 0; i < 12; i++) await rv.enqueueRevoke(`w-${i}`, `w${i}@gmail.com`, "test", null, 0);
revokeCalls.length = 0;
revokeAnswer = () => { return new Response("{}", { status: 200 }); };
const [w1, w2, w3] = await Promise.all([rv.processRevokes({ limit: 12 }), rv.processRevokes({ limit: 12 }), rv.processRevokes({ limit: 12 })]);
const per = new Map<string, number>(); for (const t of revokeCalls) per.set(t, (per.get(t) || 0) + 1);
check("每个 token 只撤销一次", revokeCalls.length === 12 && [...per.values()].every((n) => n === 1), { calls: revokeCalls.length, w1, w2, w3 });
check("全部 done、ok、token 已清掉", (await outbox()).every((x: any) => x.status === "done" && x.result === "ok" && !x.has_token));

console.log("===== 6. worker 处理中又有新的撤销 =====");
await db.query("TRUNCATE google_revoke_outbox");
await rv.enqueueRevoke("n-1", "n1@gmail.com", "test", null, 0);
await rv.processRevokes({ beforeCall: async () => { await rv.enqueueRevoke("n-2", "n2@gmail.com", "test", null, 0); } });
check("处理中的那笔 done，新来的还是 pending", (await queued("n-1"))?.status === "done" && (await queued("n-2"))?.status === "pending");
await rv.processRevokes();
check("下一次就处理新来的", (await queued("n-2"))?.status === "done");

console.log("===== 7. worker 领了以后死掉 =====");
await db.query("TRUNCATE google_revoke_outbox");
await rv.enqueueRevoke("dead-1", "d1@gmail.com", "test", null, 0);
const got = await dbm.claimRevokes("dead-worker", 5, 1);
check("死掉的 worker 领到了", got.length === 1);
check("租约还没过期 → 别人领不到", (await rv.processRevokes()).done === 0 && (await queued("dead-1"))?.status === "processing");
await wait(1200);
const rec = await rv.processRevokes();
check("租约过期 → 别人接手做完", rec.done === 1 && (await queued("dead-1"))?.status === "done", rec);
check("死掉的 worker 回来写结果 → 写不进去（租约不是它的）", !(await dbm.finishRevoke(Number(got[0].id), "dead-worker", true, "ok")));

console.log("===== 撤销失败：有限次数再试 =====");
await db.query("TRUNCATE google_revoke_outbox");
await rv.enqueueRevoke("e-1", "e1@gmail.com", "test", null, 0);
revokeAnswer = () => new Response("{}", { status: 503 });
await rv.processRevokes();
q = await queued("e-1");
check("暂时错误 → 回 pending，晚点再试", q?.status === "pending" && q?.result === "http_503" && q?.attempts === 1, q);
await db.query("UPDATE google_revoke_outbox SET attempts = 7, next_try_at = now()");
await rv.processRevokes();
check("第 8 次还失败 → 放弃（done / gave_up），不会一直试", (await queued("e-1"))?.result === "gave_up");
await rv.enqueueRevoke("e-2", "e2@gmail.com", "test", null, 0);
revokeAnswer = () => Response.json({ error: "invalid_token" }, { status: 400 });
await rv.processRevokes();
check("token 已经失效 → done（invalid_token）", (await queued("e-2"))?.result === "invalid_token");
revokeAnswer = () => new Response("{}", { status: 200 });

console.log("===== 换 token 失败 =====");
const G = await mk("gus@test.com");
st = await connect(G, "gus.g@gmail.com");
cb = await callback(st, "bad-1", "gus.g@gmail.com");
check("没拿到 token → 只记 failed，没有排撤销", !cb.ok && (await attempt(st)) === "failed" && !(await queued("rt-bad-1")));

console.log("===== 存连结失败（资料库）→ token 不会丢 =====");
const H = await mk("hal@test.com");
st = await connect(H, "hal.g@gmail.com");
await db.query(`CREATE OR REPLACE FUNCTION pg_temp.x() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`).catch(() => {});
await db.query(`CREATE FUNCTION fail_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`);
await db.query(`CREATE TRIGGER t_fail_link BEFORE INSERT ON google_links FOR EACH ROW EXECUTE FUNCTION fail_link()`);
cb = await callback(st, "c12", "hal.g@gmail.com");
await db.query("DROP TRIGGER t_fail_link ON google_links"); await db.query("DROP FUNCTION fail_link()");
check("没存连结；token 排进撤销（save_failed）；这一次 = failed", !cb.ok && !(await link(H.id)) && (await queued("rt-c12"))?.source === "save_failed" && (await attempt(st)) === "failed", cb.loc);

console.log("===== 建立日历 vs 注册到一半就退出（同时）=====");
let orphans = 0, both = 0;
for (let i = 0; i < 8; i++) {
  const U = await mk(`half${i}@test.com`, false);
  const [c, d] = await Promise.all([call(U, "POST", "calendars", { name: "X" }), call(U, "DELETE", "auth/me")]);
  if (c.status === 200 && d.data.ok === true) both++;
  orphans += Number((await one("SELECT count(*)::int n FROM calendars c WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.owner_id)"))[0].n);
}
check("不会有没有主人的日历", orphans === 0, { orphans });
check("不会两个都成功（建了日历又删了帐号）", both === 0, { both });
const cm = await one(`SELECT count(*)::int n FROM calendars c WHERE NOT EXISTS (SELECT 1 FROM calendar_members m WHERE m.calendar_id = c.id AND m.role = 'owner')`);
check("每个日历都有创建者那一行", cm[0].n === 0, cm);

console.log("===== 加入日历 vs 注册到一半就退出（同时）=====");
const O = await mk("own@test.com");
let bad = 0;
for (let i = 0; i < 6; i++) {
  const U = await mk(`joiner${i}@test.com`, false);
  const inv = await call(O, "POST", `calendars/${O.cal}/invite`, { email: `joiner${i}@test.com`, role: "editor" });
  const tok = String(inv.data.url || inv.data.token || "").split(/[/=#]/).pop();
  const [j, d] = await Promise.all([call(U, "POST", "join", { token: tok }), call(U, "DELETE", "auth/me")]);
  if (j.status === 200 && d.data.ok === true) bad++;
}
const dangling = await one("SELECT count(*)::int n FROM calendar_members m WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id)");
check("不会加入了又被删掉帐号", bad === 0 && dangling[0].n === 0, { bad, dangling });

console.log("===== 交出创建者 vs 移除对方（同时）=====");
const inv1 = async (owner: any, email: string) => {
  const r = await call(owner, "POST", `calendars/${owner.cal}/invite`, { email, role: "editor" });
  return String(r.data.url || r.data.token || "").split(/[/=#]/).pop();
};
let broken = 0;
for (let i = 0; i < 6; i++) {
  const P = await mk(`boss${i}@test.com`), M = await mk(`mate${i}@test.com`), X = await mk(`adm${i}@test.com`);
  await call(M, "POST", "join", { token: await inv1(P, `mate${i}@test.com`) });
  await call(X, "POST", "join", { token: await inv1(P, `adm${i}@test.com`) });
  await call(P, "PUT", `admin/list/${X.id}`, undefined, P.cal);
  await Promise.all([call(P, "POST", `calendars/${P.cal}/transfer`, { userId: M.id }), call(X, "DELETE", `calendars/${P.cal}/people/${M.id}`)]);
  const rows = await one("SELECT user_id, role FROM calendar_members WHERE calendar_id = $1", [P.cal]);
  const owners = rows.filter((x: any) => x.role === "owner");
  const ownerId = (await one("SELECT owner_id FROM calendars WHERE id = $1", [P.cal]))[0].owner_id;
  if (owners.length !== 1 || owners[0].user_id !== ownerId) broken++;
}
check("永远刚好一个创建者，而且 owner_id 对得上", broken === 0, { broken });

console.log("===== 两个人同时交出（A→B、A→C）=====");
broken = 0;
for (let i = 0; i < 4; i++) {
  const P = await mk(`two${i}@test.com`), M = await mk(`twob${i}@test.com`), N = await mk(`twoc${i}@test.com`);
  await call(M, "POST", "join", { token: await inv1(P, `twob${i}@test.com`) });
  await call(N, "POST", "join", { token: await inv1(P, `twoc${i}@test.com`) });
  const rr = await Promise.all([call(P, "POST", `calendars/${P.cal}/transfer`, { userId: M.id }), call(P, "POST", `calendars/${P.cal}/transfer`, { userId: N.id })]);
  const owners = await one("SELECT user_id FROM calendar_members WHERE calendar_id = $1 AND role = 'owner'", [P.cal]);
  if (owners.length !== 1 || rr.filter((x) => x.status === 200).length !== 1) broken++;
}
check("只有一个成功；还是刚好一个创建者", broken === 0, { broken });

console.log("===== 改权限 / 移除：在锁里再检查 =====");
const P = await mk("perm@test.com"), M = await mk("permm@test.com");
await call(M, "POST", "join", { token: await inv1(P, "permm@test.com") });
r = await call(P, "DELETE", `calendars/${P.cal}/people/${P.id}`);
check("创建者不能离开", r.status === 409, r);
r = await call(M, "DELETE", `calendars/${P.cal}/people/${P.id}`);
check("一般成员不能移除别人", r.status === 403, r);
r = await call(P, "PATCH", `calendars/${P.cal}/people/${M.id}`, { role: "viewer" });
check("创建者改权限 → ok", r.status === 200 && (await one("SELECT role FROM calendar_members WHERE calendar_id = $1 AND user_id = $2", [P.cal, M.id]))[0].role === "viewer", r);
await call(M, "DELETE", `calendars/${P.cal}/people/${M.id}`);
r = await call(P, "PATCH", `calendars/${P.cal}/people/${M.id}`, { role: "editor" });
check("对方已经离开 → 409（不会假装成功）", r.status === 409 && r.data.code === "member_changed", r);

console.log("===== 排程：删掉没完成的注册 =====");
const S1 = await mk("stale1@test.com", false), S2 = await mk("stale2@test.com", false);
await db.query("UPDATE users SET created_at = now() - interval '2 hours' WHERE id = ANY($1)", [[S1.id, S2.id]]);
await db.query("UPDATE users SET removed_at = now() WHERE id = $1", [S2.id]);
const n = await dbm.dropUnfinishedSignups();
check("删掉超过 1 小时的；管理员移除的保留", n >= 1 && !(await dbm.getUser(S1.id)) && !!(await one("SELECT 1 FROM users WHERE id = $1", [S2.id])).length);

await settle();
await db.end();
await server.shutdown();
console.log(fails ? `❌ ${fails} 项没通过` : "✅ 全部通过");
Deno.exit(fails ? 1 : 0);
