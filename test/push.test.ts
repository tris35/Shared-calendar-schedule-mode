// 手机通知：到时间的提醒送到日历里每个成员的手机；每个提醒只送一次；不是成员的不送；手机取消了（410）就删掉订阅。
// 假的推送服务会照手机的方式解密内容，确认加密和 VAPID 签名是对的。
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/push.test.ts
import pg from "pg";
import { Buffer } from "node:buffer";
const PORT = 9103;
Deno.env.set("PUSH_TEST_ENDPOINT", `http://localhost:${PORT}/push/`);
Deno.env.set("API_BASE", "http://localhost:1/functions/v1/api");
const { sendDueReminders, upcomingFor } = await import("../supabase/functions/api/lib/push.mts");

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
  ph.got.push({ ...(await decrypt(ph, new Uint8Array(await req.arrayBuffer()))), at: Date.now() }); // at = 收到的时间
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
const gaps = ["a1", "a2", "b1"].map((n) => { const g = phones.get(n)!.got; return g.length === 2 ? g[1].at - g[0].at : -1; });
check(gaps.every((x) => x >= 150), `同一台手机的 2 则一个一个到，中间隔开（不是同时到）：${gaps.join(", ")} ms`);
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

// 准时：下一分钟内要发的先准备好，等到那一秒才发；同一秒有 3 个 → 每个隔 1 秒
phones.get("a2")!.status = 201;
for (const t of ["on1", "on2", "on3"]) await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ($1, $2, 1, '[{"n":10,"u":"min"}]')`, [t, new Date(now + 3_000 + 10 * 60_000).toISOString()]);
const t9 = Date.now();
const r9 = await sendDueReminders("https://site.example/app/", now, { gapMs: 1000 });
const gotAt = phones.get("b1")!.got.filter((g) => g.title.startsWith("on")).map((g) => g.at as number);
const ons = phones.get("b1")!.got.filter((g) => g.title.startsWith("on")).map((g) => g.title).join(",");
check(r9.due === 3 && ons === "on1,on2,on3", `下一分钟内的提醒也发了，顺序对：${ons} ${JSON.stringify(r9)}`);
check(gotAt.length === 3 && gotAt[0] - t9 >= 2_900 && gotAt[0] - t9 <= 3_400, `等到那一秒才发（不早、不慢）：第一个在 ${gotAt[0] - t9} ms（应该约 3000）`);
check(gotAt.length === 3 && gotAt[1] - gotAt[0] >= 900 && gotAt[2] - gotAt[1] >= 900 && gotAt[2] - gotAt[0] <= 2_600, `每个隔约 1 秒：${gotAt.map((x) => x - t9).join(", ")} ms`);
const r10 = await sendDueReminders("https://site.example/app/", now + 60_000, { gapMs: 0 });
check(r10.due === 0, "下一次排程不会重复发");

// 晚了几分钟（排程慢了）→ 15 分钟内补送
await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('late', $1, 1, '[{"n":10,"u":"min"}]')`, [iso(2)]);
const r5 = await sendDueReminders("https://site.example/app/", now);
check(r5.due === 1, "晚了几分钟：15 分钟内还是会补送");

// Android App：每个人只拿到自己日历的提醒；时间对；改了开始时间 → key 变
{
  const owners = (await db.query("SELECT DISTINCT user_id FROM calendar_members")).rows.map((r: any) => r.user_id);
  const uid = owners[0];
  const mine = new Set((await db.query("SELECT calendar_id FROM calendar_members WHERE user_id = $1", [uid])).rows.map((r: any) => r.calendar_id));
  await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('up1', $1, 1, '[{"n":30,"u":"min"}]')`, [new Date(now + 3 * 3600_000).toISOString()]);
  const other = (await db.query("SELECT id FROM calendars WHERE id <> ALL($1::int[]) LIMIT 1", [[...mine]])).rows[0]?.id;
  if (other) await db.query(`INSERT INTO events (title, start, calendar_id, reminders) VALUES ('notmine', $1, $2, '[{"n":30,"u":"min"}]')`, [new Date(now + 3 * 3600_000).toISOString(), other]);
  const items = await upcomingFor(uid, "zh", "https://site.example/app/", now);
  const up1 = items.find((x) => x.title === "up1");
  const inMine = mine.has(1);
  check(inMine ? !!up1 && up1.at === now + 3 * 3600_000 - 30 * 60_000 && up1.url.includes("ev=") : !up1, `Android：提醒时间对（开始前 30 分钟）${up1 ? up1.key : "-"}`);
  check(!items.some((x) => x.title === "notmine"), "Android：别人日历的活动不会出现");
  check(items.every((x) => x.at >= now - 60_000) && new Set(items.map((x) => x.key)).size === items.length, `Android：只有还没到的、key 不重复（${items.length} 个）`);
  if (up1) {
    await db.query("UPDATE events SET start = $1 WHERE title = 'up1'", [new Date(now + 4 * 3600_000).toISOString()]);
    const up2 = (await upcomingFor(uid, "zh", "https://site.example/app/", now)).find((x) => x.title === "up1");
    check(!!up2 && up2.key !== up1.key, "Android：改了开始时间 → key 变了（手机会取消旧的、排新的）");
  }
}

// 多天的全天活动：每一天都提醒（30–31 → 29 号 9:00、30 号 9:00 各一次）
{
  const day0 = Date.UTC(2031, 0, 10) - 8 * 3600_000; // 吉隆坡 2031-01-10 00:00
  await db.query(`INSERT INTO events (title, start, "end", all_day, calendar_id, reminders) VALUES ('multi', $1, $2, true, 1, '[{"n":1,"u":"day"}]')`, [new Date(day0).toISOString(), new Date(day0 + 86400_000).toISOString()]);
  const nine1 = day0 - 15 * 3600_000, nine2 = nine1 + 86400_000; // 前一天 9:00、第一天 9:00
  const a = await sendDueReminders("https://site.example/app/", nine1 - 30_000, { gapMs: 0 });
  const b = await sendDueReminders("https://site.example/app/", nine2 - 30_000, { gapMs: 0 });
  const rows = (await db.query("SELECT ps.start FROM push_sent ps JOIN events e ON e.id = ps.event_id WHERE e.title = 'multi' ORDER BY ps.start")).rows;
  check(a.due >= 1 && b.due >= 1 && rows.length === 2, `多天活动：每一天都提醒（${rows.length} 次）`);
  const owners = (await db.query("SELECT user_id FROM calendar_members WHERE calendar_id = 1 LIMIT 1")).rows;
  if (owners[0]) {
    const items = (await upcomingFor(owners[0].user_id, "zh", "https://site.example/app/", nine1 - 3600_000)).filter((x) => x.title === "multi");
    check(items.length === 2 && items[0].at === nine1 && items[1].at === nine2 && items[0].key !== items[1].key, `Android：多天活动每一天各一个闹钟（${items.length} 个）`);
  }
}

await db.end(); await server.shutdown();
if (fails) { console.log(`❌ ${fails} 项没通过`); Deno.exit(1); }
console.log("✅ 手机通知全部通过");
Deno.exit(0);
