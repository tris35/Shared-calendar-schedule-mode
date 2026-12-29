// 手机通知：到时间的提醒送到日历里每个成员的手机；每个提醒只送一次；不是成员的不送；手机取消了（410）就删掉订阅。
// 假的推送服务会照手机的方式解密内容，确认加密和 VAPID 签名是对的。
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/push.test.ts
import pg from "pg";
import { Buffer } from "node:buffer";
const PORT = 9103;
Deno.env.set("PUSH_TEST_ENDPOINT", `http://localhost:${PORT}/push/`);
Deno.env.set("API_BASE", "http://localhost:1/functions/v1/api");
const { sendDueReminders } = await import("../supabase/functions/api/lib/push.mts");

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const enc = new TextEncoder();
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}
// 一台「手机」：自己的金钥
async function phone(name: string) {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return { name, kp, pub, auth: crypto.getRandomValues(new Uint8Array(16)), got: [] as any[], status: 201 };
}
async function decrypt(ph: Awaited<ReturnType<typeof phone>>, body: Uint8Array) {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ph.kp.privateKey, 256));
  const ikm = await hmac(await hmac(ph.auth, shared), cat(enc.encode("WebPush: info\0"), ph.pub, asPub, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, k, ct));
  return JSON.parse(new TextDecoder().decode(pt.slice(0, pt.lastIndexOf(2))));
}
async function vapidOk(h: string, endpoint: string) {
  const m = h.match(/^vapid t=([^,]+), k=(.+)$/); if (!m) return false;
  const [head, body, sig] = m[1].split(".");
  const key = await crypto.subtle.importKey("raw", Buffer.from(m[2], "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const okSig = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(sig, "base64url"), enc.encode(`${head}.${body}`));
  return okSig && JSON.parse(Buffer.from(body, "base64url").toString()).aud === new URL(endpoint).origin;
}

const phones = new Map<string, Awaited<ReturnType<typeof phone>>>();
let badVapid = 0;
const server = Deno.serve({ port: PORT, onListen() {} }, async (req) => {
  const ph = phones.get(new URL(req.url).pathname.split("/").pop()!);
  if (!ph) return new Response(null, { status: 404 });
  if (!(await vapidOk(req.headers.get("authorization") || "", req.url))) badVapid++;
  if (ph.status !== 201) return new Response(null, { status: ph.status });
  ph.got.push(await decrypt(ph, new Uint8Array(await req.arrayBuffer())));
  return new Response(null, { status: 201 });
});

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, push_subscriptions, push_sent RESTART IDENTITY CASCADE");
await db.query("INSERT INTO users (email, name, password_hash, lang) VALUES ('a@x.com','A','x','zh'), ('b@x.com','B','x','en'), ('c@x.com','C','x','en')");
await db.query("INSERT INTO calendars (name, owner_id, timezone) VALUES ('A', 1, 'Asia/Kuala_Lumpur')");
await db.query("INSERT INTO calendar_members (calendar_id, user_id, role) VALUES (1,1,'owner'), (1,2,'member')"); // C 不是成员
for (const [uid, name] of [[1, "a1"], [1, "a2"], [2, "b1"], [3, "c1"]] as const) {
  const ph = await phone(name); phones.set(name, ph);
  await db.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)", [uid, `http://localhost:${PORT}/push/${name}`, b64u(ph.pub), b64u(ph.auth)]);
}
const now = Date.parse("2027-03-01T02:00:00Z"); // 吉隆坡 10:00
const iso = (min: number) => new Date(now + min * 60_000).toISOString();
// 1) 15 分钟后开始，提醒「前 15 分钟」→ 现在送
await db.query(`INSERT INTO events (title, start, "end", calendar_id, reminders, location) VALUES ('拍婚纱', $1, $2, 1, '[{"n":15,"u":"min"}]', '吉隆坡')`, [iso(15), iso(75)]);
// 2) 1 小时后开始，提醒「前 15 分钟」→ 还没到
await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('later', $1, 1, '[{"n":15,"u":"min"}]')`, [iso(60)]);
// 3) 没有提醒 → 不送
await db.query(`INSERT INTO events (title, start, calendar_id) VALUES ('no remind', $1, 1)`, [iso(15)]);
// 4) 已删除 → 不送
await db.query(`INSERT INTO events (title, start, calendar_id, reminders, deleted_at) VALUES ('gone', $1, 1, '[{"n":15,"u":"min"}]', now())`, [iso(15)]);
// 5) 全天活动明天，「前 1 天」= 今天早上 9:00（吉隆坡）→ 现在 10:00，晚了 60 分钟 → 超过 15 分钟不补送
await db.query(`INSERT INTO events (title, start, all_day, calendar_id, reminders) VALUES ('allday', '2027-03-01T16:00:00Z', true, 1, '[{"n":1,"u":"day"}]')`);
// 6) 纽约时区的活动：开始前 5 分钟
await db.query(`INSERT INTO events (title, start, calendar_id, reminders, time_zone) VALUES ('NY call', $1, 1, '[{"n":5,"u":"min"}]', 'America/New_York')`, [iso(5)]);

let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? "✅" : "❌"} ${msg}`); if (!ok) fails++; };
const titles = (n: string) => phones.get(n)!.got.map((g) => g.title).sort().join(",");

const t1 = Date.now();
const r1 = await sendDueReminders("https://site.example/app/", now, { gapMs: 200 });
check(Date.now() - t1 >= 5 * 200, `6 则一个一个送，中间隔开（不是同时到）：${Date.now() - t1} ms`);
const res = (await db.query("SELECT results FROM push_sent ORDER BY event_id")).rows.map((r: any) => r.results);
check(res.length === 2 && res.every((x: string) => x === "201,201,201"), `每个提醒记下每台手机的结果：${JSON.stringify(res)}`);
check(r1.due === 2 && r1.sent === 6, `到时间的提醒：2 个，送出 6 则（3 台成员手机 × 2） → ${JSON.stringify(r1)}`);
check(titles("a1") === "NY call,拍婚纱" && titles("a2") === "NY call,拍婚纱" && titles("b1") === "NY call,拍婚纱", "成员的每台手机都收到（同一个人两台手机都收到）");
check(phones.get("c1")!.got.length === 0, "不是这个日历成员的人收不到");
check(badVapid === 0, "VAPID 签名正确，推送服务认得");
const a = phones.get("a1")!.got.find((g) => g.title === "拍婚纱"), b = phones.get("b1")!.got.find((g) => g.title === "拍婚纱");
check(a?.body === "今天 上午10:15 – 上午11:15 · 吉隆坡", `中文内容：${a?.body}`);
check(b?.body === "Today 10:15 AM – 11:15 AM · 吉隆坡", `英文内容：${b?.body}`);
check(a?.url === "https://site.example/app/?cal=1&ev=1", `点通知打开那个活动：${a?.url}`);
const ny = phones.get("b1")!.got.find((g) => g.title === "NY call");
check(/New York/.test(ny?.body || "") && /9:05 PM/.test(ny?.body || ""), `纽约时间显示纽约的钟点：${ny?.body}`);

const r2 = await sendDueReminders("https://site.example/app/", now + 60_000);
check(r2.due === 0 && phones.get("a1")!.got.length === 2, "下一分钟再跑：不会重复送");

// 改了开始时间 → 新时间的提醒会再送
await db.query(`UPDATE events SET start = $1 WHERE id = 1`, [iso(16)]);
const r3 = await sendDueReminders("https://site.example/app/", now + 60_000);
check(r3.due === 1, "改了时间：新的时间会再提醒一次");

// 手机取消了通知（410）→ 删掉订阅
phones.get("a2")!.status = 410;
await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('x', $1, 1, '[{"n":10,"u":"min"}]')`, [iso(12)]);
const r4 = await sendDueReminders("https://site.example/app/", now + 2 * 60_000);
const left = (await db.query("SELECT endpoint FROM push_subscriptions ORDER BY id")).rows.map((r: any) => r.endpoint.split("/").pop()).join(",");
check(r4.gone === 1 && left === "a1,b1,c1", `取消通知的手机删掉订阅：${left}`);

// 晚了几分钟（排程慢了）→ 15 分钟内补送
await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('late', $1, 1, '[{"n":10,"u":"min"}]')`, [iso(2)]);
const r5 = await sendDueReminders("https://site.example/app/", now);
check(r5.due === 1, "晚了几分钟：15 分钟内还是会补送");

await db.end(); await server.shutdown();
if (fails) { console.log(`❌ ${fails} 项没通过`); Deno.exit(1); }
console.log("✅ 手机通知全部通过");
Deno.exit(0);
