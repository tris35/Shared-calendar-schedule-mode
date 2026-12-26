// 地点、网址、自订提醒（同步到 Google）、附加文件、重复活动带着这些
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/details.test.ts
import pg from "pg";
const PORT = 9105;
const bodies: any[] = [];
const server = Deno.serve({ port: PORT, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/token") return Response.json({ access_token: "fake", expires_in: 3600 });
  if (u.pathname.endsWith("/calendarList")) return Response.json({ items: [{ id: "a@x.com", summary: "A", primary: true }] });
  if (req.method === "PATCH" || req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    bodies.push(b);
    if (req.method === "PATCH") return Response.json({}, { status: 404 });
    return Response.json({ id: b.id, etag: "1", status: "confirmed" });
  }
  return Response.json({ items: [] });
});
for (const [k, v] of Object.entries({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_URL: `http://localhost:${PORT}/token`, GOOGLE_API_BASE: `http://localhost:${PORT}`, API_BASE: "http://localhost:8081", ADMIN_EMAILS: "" })) Deno.env.set(k, v);
const dir = await Deno.makeTempDir(); Deno.env.set("LOCAL_PHOTO_DIR", dir);
const { handle } = await import("../supabase/functions/api/index.ts");
const g = await import("../supabase/functions/api/lib/gcal.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, event_series RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)}`); if (!ok) fails++; };
const flush = () => Promise.all(((globalThis as any).__pending ??= []).splice(0));
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const isForm = body instanceof FormData;
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { ...(isForm ? {} : { "content-type": "application/json" }), "x-lang": "zh", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }));
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, headers: res.headers, data: ct.includes("json") ? await res.json() : await res.arrayBuffer() as any };
}
const B = (await call(null, "POST", "auth/signup", { email: "boss@test.com", name: "TLW", password: "abc123!" })).data.token;
await call(B, "PATCH", "auth/me", { emoji: "🦊", color: "#ff8fb8" });
await call(B, "POST", "calendars", { name: "The Legend" });
await call(B, "PATCH", "auth/me", { onboarded: true });
const wall = (ymd: string, hm: string) => new Date(`${ymd}T${hm}:00+08:00`).toISOString();

// ---------- 建立：地点、网址、提醒 ----------
let r = await call(B, "POST", "events", { title: "6214 PW", template_id: "normal", start: wall("2027-03-10", "10:00"), end: wall("2027-03-10", "12:00"),
  location: "Straits Quay, Penang", url: "drive.google.com/abc", reminders: [{ n: 1, u: "day" }, { n: 2, u: "hour" }] });
check("create with location / url / reminders", r.status === 200 && r.data.location === "Straits Quay, Penang" && r.data.url === "https://drive.google.com/abc" && JSON.stringify(r.data.reminders) === '[{"n":1,"u":"day"},{"n":2,"u":"hour"}]', r.data);
const id = r.data.id;
r = await call(B, "POST", "events", { title: "坏", template_id: "normal", start: wall("2027-03-10", "10:00"), reminders: [{ n: 1, u: "year" }] });
check("bad reminder refused", r.status === 400, r);
r = await call(B, "POST", "events", { title: "坏2", template_id: "normal", start: wall("2027-03-10", "10:00"), reminders: Array.from({ length: 6 }, (_, i) => ({ n: i + 1, u: "min" })) });
check("more than 5 reminders refused", r.status === 400, r);
r = await call(B, "PATCH", `events/${id}`, { reminders: [], location: "", url: "" });
check("clear reminders / location / url", JSON.stringify(r.data.reminders) === "[]" && r.data.location === null && r.data.url === null, r.data);
r = await call(B, "PATCH", `events/${id}`, { reminders: [{ n: 30, u: "min" }, { n: 1, u: "week" }], location: "Penang Hill", url: "https://instagram.com/x" });
check("set again", r.data.location === "Penang Hill" && r.data.reminders.length === 2, r.data);

// ---------- Google：提醒、地点、网址 ----------
await db.query("INSERT INTO google_links (user_id, gmail, refresh_token, calendar_id, app_calendar_id) VALUES (1,'a@x.com','rt','a@x.com',1)");
await g.syncEvent(id, "http://site");
let body = bodies.at(-1);
check("Google gets reminders 30 min + 1 week", JSON.stringify(body?.reminders?.overrides?.map((o: any) => o.minutes).sort((a: number, b: number) => a - b)) === "[30,10080]", body?.reminders);
check("Google gets location", body?.location === "Penang Hill", body?.location);
check("Google description has the URL", String(body?.description).includes("https://instagram.com/x"), body?.description);
// 全天活动：前 1 天 = 前一天早上 9:00（跟 TimeTree 一样；Google：900 分钟）
r = await call(B, "POST", "events", { title: "Off day", template_id: "normal", all_day: true, start: wall("2027-03-12", "00:00"), reminders: [{ n: 1, u: "day" }, { n: 0, u: "day" }] });
await g.syncEvent(r.data.id, "http://site");
body = bodies.at(-1);
check("all-day: 1 day before → 9:00 day before (900), same day → 0", JSON.stringify(body?.reminders?.overrides?.map((o: any) => o.minutes).sort((a: number, b: number) => a - b)) === "[0,900]", body?.reminders);
// 旧的活动（没有设过提醒）→ 跟以前一样：前一天 12:00
const old = (await db.query("INSERT INTO events (title, start, \"end\", all_day, calendar_id, remind) VALUES ('旧', $1, $2, FALSE, 1, TRUE) RETURNING id", [wall("2027-03-15", "15:00"), wall("2027-03-15", "16:00")])).rows[0].id;
await g.syncEvent(old, "http://site");
body = bodies.at(-1);
check("old event keeps day-before-12:00 reminder", body?.reminders?.overrides?.[0]?.minutes === 27 * 60, body?.reminders);

// ---------- 附加文件 ----------
const fd = new FormData();
fd.append("files", new File([new Uint8Array(2000).fill(65)], "报价单.pdf", { type: "application/pdf" }));
fd.append("files", new File(["a,b\n1,2"], "list.csv", { type: "text/csv" }));
r = await call(B, "POST", `events/${id}/files`, fd);
check("upload 2 files", r.status === 200 && r.data.files?.length === 2 && r.data.files[0].name === "报价单.pdf" && r.data.files[0].size === 2000, r.data.files);
const fid = r.data.files[0].id;
r = await call(B, "GET", `files/${fid}`);
check("download file (right bytes + filename)", r.status === 200 && r.data.byteLength === 2000 && /UTF-8''%E6%8A%A5/.test(r.headers.get("content-disposition") || ""), [r.status, r.headers.get("content-disposition")]);
const big = new FormData(); big.append("files", new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.zip", { type: "application/zip" }));
r = await call(B, "POST", `events/${id}/files`, big);
check("file over 10MB refused", r.status === 400 && /10MB/.test(r.data.error), r.data);
const sp = (await db.query("SELECT COALESCE(SUM(size),0)::int AS n FROM event_files")).rows[0].n;
check("files counted in storage", sp === 2007, sp);
// 别人看不到
const other = (await call(null, "POST", "auth/signup", { email: "o@test.com", name: "O", password: "abc123!" })).data.token;
await call(other, "PATCH", "auth/me", { emoji: "🐼", color: "#88ccff" });
await call(other, "POST", "calendars", { name: "Other" });
await call(other, "PATCH", "auth/me", { onboarded: true });
r = await call(other, "GET", `files/${fid}`);
check("someone outside the calendar can't download", r.status === 404 || r.status === 403, r.status);
r = await call(B, "DELETE", `files/${fid}`);
const left = (await call(B, "GET", `events/${id}`)).data.files;
check("delete file", r.data.ok === true && left.length === 1, left);

// ---------- 重复活动带着地点、网址、提醒 ----------
r = await call(B, "POST", "events", { title: "全体集会", template_id: "normal", all_day: true, start: wall("2027-01-07", "00:00"), location: "Studio", reminders: [{ n: 1, u: "day" }], repeat: { freq: "weekly", until_date: "2027-01-28" } });
await flush();
let s = (await db.query("SELECT location, reminders FROM events WHERE series_id = $1 ORDER BY start", [r.data.series_id])).rows;
check("repeat copies location + reminders", s.length === 4 && s.every((x: any) => x.location === "Studio" && JSON.stringify(x.reminders) === '[{"n":1,"u":"day"}]'), s);
const second = (await db.query("SELECT id FROM events WHERE series_id = $1 ORDER BY start OFFSET 1 LIMIT 1", [r.data.series_id])).rows[0].id;
await call(B, "PATCH", `events/${second}`, { location: "Penang Hill", reminders: [{ n: 2, u: "hour" }], scope: "following" });
await flush();
s = (await db.query("SELECT location, reminders FROM events WHERE series_id = $1 ORDER BY start", [r.data.series_id])).rows;
check("change following: location + reminders", s[0].location === "Studio" && s.slice(1).every((x: any) => x.location === "Penang Hill" && x.reminders[0].u === "hour"), s);

await db.end(); await server.shutdown();
await Deno.remove(dir, { recursive: true });
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
Deno.exit(fails ? 1 : 0);
