// 意见回馈：文字 / 截图都可以；空的不收；截图存起来并附在邮件里寄给管理信箱；要登录；一天最多 20 次
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/feedback.test.ts
import pg from "pg";
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "", MAIL_TEST: "1" })) Deno.env.set(k, v);
const dir = await Deno.makeTempDir(); Deno.env.set("LOCAL_PHOTO_DIR", dir);
const { handle } = await import("../supabase/functions/api/index.ts");
const { testOutbox } = await import("../supabase/functions/api/lib/mail.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, feedback RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 300)}`); if (!ok) fails++; };
const flush = () => Promise.all(((globalThis as any).__pending ??= []).splice(0));
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const isForm = body instanceof FormData;
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { ...(isForm ? {} : { "content-type": "application/json" }), "x-lang": "zh", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
// 1×1 的 JPEG 照片
const JPG = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="), (c) => c.charCodeAt(0));
const form = (o: Record<string, any>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

let r = await call(null, "POST", "auth/signup", { email: "amy@test.com", name: "Amy", password: "abc123!x" });
const tok = r.data.token;
await call(tok, "POST", "calendars", { name: "Shop" });

r = await call(null, "POST", "feedback", form({ text: "hi" }));
check("Needs login", r.status === 401, r);

r = await call(tok, "POST", "feedback", form({ text: "   " }));
check("Empty feedback refused", r.status >= 400, r);

r = await call(tok, "POST", "feedback", form({ text: "月历的字太小", page: "calendar", device: "Test phone" }));
await flush();
check("Text feedback saved", r.status === 200 && !!r.data.id, r);
let m = testOutbox.at(-1);
check("Emailed to the alert address with text, name and page", !!m && m.to[0] === "szeyinkeow@gmail.com" && /月历的字太小/.test(m.text) && /Amy/.test(m.subject) && /calendar/.test(m.text) && !m.attachments, m);

r = await call(tok, "POST", "feedback", form({ text: "", shot: new File([JPG], "s.jpg", { type: "image/jpeg" }) }));
await flush();
check("Screenshot-only feedback saved", r.status === 200, r);
const row = (await db.query("SELECT * FROM feedback WHERE id = $1", [r.data.id])).rows[0];
check("Screenshot stored", !!row?.shot_key && /^feedback\//.test(row.shot_key), row);
m = testOutbox.at(-1);
check("Screenshot attached to the email", m?.attachments?.length === 1 && m.attachments[0].content.length === JPG.length, m?.attachments?.length);

r = await call(tok, "POST", "feedback", form({ text: "x", shot: new File([new Uint8Array(10)], "a.pdf", { type: "application/pdf" }) }));
check("Non-image refused", r.status >= 400, r);

await db.query("INSERT INTO feedback (user_id, body) SELECT 1, 'x' FROM generate_series(1, 20)");
r = await call(tok, "POST", "feedback", form({ text: "one more" }));
check("At most 20 a day", r.status >= 400, r);

await db.end();
console.log(fails ? `❌ ${fails} failed` : "✅ all passed");
Deno.exit(fails ? 1 : 0);
