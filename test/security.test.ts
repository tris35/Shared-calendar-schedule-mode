// 安全：登录不会过期、登出后旧钥匙失效、忘记密码次数限制、备份留 4 份而且可以复原
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/security.test.ts
import pg from "pg";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "" })) Deno.env.set(k, v);
for (const k of ["GMAIL_USER", "GMAIL_APP_PASSWORD", "SUPABASE_SERVICE_ROLE_KEY"]) Deno.env.delete(k);
const dir = await Deno.makeTempDir(); Deno.env.set("LOCAL_PHOTO_DIR", dir);
const { handle } = await import("../supabase/functions/api/index.ts");
const { sign, getSettings } = await import("../supabase/functions/api/lib/settings.mts");
const dbm = await import("../supabase/functions/api/lib/db.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, event_series, saved_backups, photo_backups, password_resets, reset_attempts, revoked_tokens, login_attempts RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 300)}`); if (!ok) fails++; };
const flush = () => Promise.all(((globalThis as any).__pending ??= []).splice(0));
async function call(token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const isForm = body instanceof FormData;
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { ...(isForm ? {} : { "content-type": "application/json" }), "x-lang": "zh", ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json().catch(() => ({})) as any };
}
const PW = "abc123!x", email = "owner@test.com";

// ---------- 登录、登出 ----------
let r = await call(null, "POST", "auth/signup", { email, name: "Owner", password: PW });
const A = r.data.token;
const B = (await call(null, "POST", "auth/login", { email, password: PW })).data.token;
const user = (await db.query("SELECT * FROM users WHERE email = $1", [email])).rows[0];
// 旧版的钥匙（没有 n）也要能继续用，大家不用马上重新登录
const oldToken = async (days: number) => {
  const p = Buffer.from(JSON.stringify({ u: user.id, t: Date.now() - days * 86400_000 })).toString("base64url");
  return `${p}.${await sign(`session:${p}:${user.password_hash.slice(-16)}`)}`;
};
check("更新前的登录、很久以前的登录 → 都还能用", (await call(await oldToken(1), "GET", "auth/me")).status === 200 && (await call(await oldToken(400), "GET", "auth/me")).status === 200);
check("登出要先登录", (await call(null, "POST", "auth/logout")).status === 401);
r = await call(A, "POST", "auth/logout");
check("登出成功", r.status === 200 && r.data.ok, r);
check("登出后旧钥匙不能再用", (await call(A, "GET", "auth/me")).status === 401);
check("另一台装置不受影响", (await call(B, "GET", "auth/me")).status === 200);
check("资料库只存 hash", !(await db.query("SELECT 1 FROM revoked_tokens WHERE token_hash = $1", [A])).rowCount && (await db.query("SELECT 1 FROM revoked_tokens")).rowCount === 1);

// ---------- 忘记密码 ----------
const send = (e: string, ip: string) => call(null, "POST", "auth/forgot", { email: e }, { "cf-connecting-ip": ip });
const older = () => db.query("UPDATE reset_attempts SET at = at - INTERVAL '30 seconds'");
const codes: Record<string, number[]> = {};
for (const e of [email, "nobody@test.com"]) {
  codes[e] = [];
  for (let i = 0; i < 6; i++) { codes[e].push((await send(e, `1.1.1.${e.length}`)).status); await older(); }
}
check("同一个 Email 每小时最多 5 次（第 6 次挡下来）", codes[email][5] === 429 && !codes[email].slice(0, 5).includes(429), codes);
check("没注册的 Email 也一样挡", codes["nobody@test.com"][5] === 429 && !codes["nobody@test.com"].slice(0, 5).includes(429), codes);
await db.query("UPDATE reset_attempts SET at = at - INTERVAL '1 hour'");
check("过 1 小时又可以", (await send(email, "1.1.1.1")).status !== 429);
check("20 秒内再要 → 请等一下", (await send(email, "1.1.1.1")).status === 429);
await db.query("TRUNCATE reset_attempts");
const ipRes: number[] = [];
for (let i = 0; i < 21; i++) ipRes.push((await send(`x${i}@test.com`, "2.2.2.2")).status);
check("同一个 IP 每小时最多 20 次", ipRes[20] === 429 && !ipRes.slice(0, 20).includes(429), ipRes);

const setCode = (code: string) => dbm.saveReset(email, crypto.createHash("sha256").update(`${email}:${code}:pepper`).digest("hex"));
const tryCode = (code: string, ip = "3.3.3.3") => call(null, "POST", "auth/reset", { email, code, password: "newpw1!" }, { "cf-connecting-ip": ip });
await db.query("TRUNCATE reset_attempts"); await setCode("123456");
await Promise.all(Array.from({ length: 12 }, (_, i) => tryCode(String(200000 + i))));
check("同时送 12 个错的验证码 → 只算 5 次", (await db.query("SELECT attempts FROM password_resets WHERE email = $1", [email])).rows[0].attempts === 5);
check("错 5 次后，对的验证码也不能用", (await tryCode("123456")).status === 400);
for (let i = 0; i < 3; i++) { await setCode("123456"); for (let j = 0; j < 5; j++) await tryCode("999999"); }
await setCode("123456");
check("一直要新验证码也不能无限试（每小时 25 次）", (await tryCode("123456")).status === 429);
await db.query("TRUNCATE reset_attempts"); await setCode("123456");
r = await tryCode("123456");
check("正常重设密码可以用", r.status === 200 && !!r.data.token, r);
const T = r.data.token;
check("重设密码后，其他装置登出", (await call(B, "GET", "auth/me")).status === 401);

// ---------- 备份 ----------
r = await call(T, "POST", "calendars", { name: "The Legend" });
const cal = r.data.id;
await call(T, "PATCH", "auth/me", { onboarded: true });
r = await call(T, "POST", "events", { title: "每周休息", template_id: "normal", start: "2027-03-10T02:00:00Z", end: "2027-03-10T03:00:00Z", repeat: { freq: "weekly", every: 1, until: "2027-04-10" } });
const ev = r.data.id;
check("重复活动建立了", !!ev && (await db.query("SELECT 1 FROM event_series")).rowCount === 1, r);
const fd = new FormData(); fd.append("files", new File(["hello"], "a.txt", { type: "text/plain" }));
r = await call(T, "POST", `events/${ev}/files`, fd); check("附加文件上传", r.status === 200, r);
await flush();
const cron = { "x-cron-key": (await getSettings()).cronKey };
for (let i = 0; i < 6; i++) { r = await call(null, "POST", "cron/backup", undefined, cron); if (r.status !== 200) break; }
check("备份跑得起来", r.status === 200 && r.data.ok, r);
const saved = (await db.query("SELECT id, json FROM saved_backups WHERE calendar_id = $1 ORDER BY id", [cal])).rows;
check("留最近 4 份", saved.length === 4 && saved[3].id === Math.max(...saved.map((x: any) => x.id)), saved.map((x: any) => x.id));
const t = JSON.parse(saved[3].json).tables;
check("备份包括重复设定和附加文件", t.event_series.length === 1 && t.event_files.length === 1, { s: t.event_series?.length, f: t.event_files?.length });
check("备份没有密码", !saved[3].json.includes("password_hash") && !saved[3].json.includes("scrypt$"));
const fkey = t.event_files[0].blob_key;
check("附加文件也多存一份", (await db.query("SELECT 1 FROM photo_backups WHERE blob_key = $1", [fkey])).rowCount === 1);
// 复原：把活动、重复设定、附加文件的资料清空，再从备份放回去，要一模一样
const snap = async (tb: string) => JSON.stringify((await db.query(`SELECT to_jsonb(x) AS j FROM ${tb} x ORDER BY id`)).rows);
const TB = ["event_series", "events", "event_files"], before = await Promise.all(TB.map(snap));
await db.query("BEGIN");
await db.query("DELETE FROM events"); await db.query("DELETE FROM event_series");
for (const tb of TB) await db.query(`INSERT INTO ${tb} SELECT * FROM json_populate_recordset(NULL::${tb}, $1::json)`, [JSON.stringify(t[tb])]);
const after: string[] = []; for (const tb of TB) after.push(await snap(tb));
await db.query("ROLLBACK");
const same = TB.map((tb, i) => {
  const norm = (s: string) => s.replace(/\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)/g, (x) => new Date(x).toISOString()); // 备份的时间只到毫秒
  return norm(before[i]) === norm(after[i]) ? null : tb;
}).filter(Boolean);
const fields = (tb: string) => { const i = TB.indexOf(tb), x = JSON.parse(before[i]), y = JSON.parse(after[i]); return Object.keys(x[0]?.j || {}).filter((k) => JSON.stringify(x[0].j[k]) !== JSON.stringify(y[0]?.j?.[k])).map((k) => [k, x[0].j[k], y[0]?.j?.[k]]); };
check("从备份复原 → 资料一样", !same.length, same.map((tb) => [tb, fields(tb as string)]));
// 删掉的附加文件：备份多留 28 天
await call(T, "DELETE", `files/${t.event_files[0].id}`); await flush();
await call(null, "POST", "cron/backup", undefined, cron);
check("刚删掉的文件 → 备份还在", (await db.query("SELECT 1 FROM photo_backups WHERE blob_key = $1", [fkey])).rowCount === 1);
await db.query("UPDATE photo_backups SET gone_at = NOW() - INTERVAL '29 days'");
await call(null, "POST", "cron/backup", undefined, cron);
check("超过 28 天 → 备份清掉", (await db.query("SELECT 1 FROM photo_backups WHERE blob_key = $1", [fkey])).rowCount === 0);

await db.end();
console.log(fails ? `❌ ${fails} 项没通过` : "✅ 全部通过");
Deno.exit(fails ? 1 : 0);
