// 用户动线测试：一个人从注册到日常使用，再加一位同事，一步一步走完，确认前端会按的每个按钮后端都接得住
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/flow.test.ts
import pg from "pg";
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:8081", APP_URL: "http://localhost:8080", ADMIN_EMAILS: "" })) Deno.env.set(k, v);
const dir = await Deno.makeTempDir(); Deno.env.set("LOCAL_PHOTO_DIR", dir);
const { handle } = await import("../supabase/functions/api/index.ts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, event_series RESTART IDENTITY CASCADE");
let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)?.slice(0, 300)}`); if (!ok) fails++; };
const flush = () => Promise.all(((globalThis as any).__pending ??= []).splice(0));
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const isForm = body instanceof FormData;
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { ...(isForm ? {} : { "content-type": "application/json" }), "x-lang": "zh", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }));
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, data: ct.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()) as any };
}
const ok = (r: { status: number }) => r.status >= 200 && r.status < 300;
// 1×1 的 JPEG 照片
const JPG = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="), (c) => c.charCodeAt(0));
const wall = (ymd: string, hm: string) => new Date(`${ymd}T${hm}:00+08:00`).toISOString();

// ---------- 1. 注册、第一次设定 ----------
let r = await call(null, "POST", "auth/signup", { email: "owner@test.com", name: "Owner", password: "abc123!x" });
check("注册", ok(r) && !!r.data.token, r);
const O = r.data.token, ownerId = r.data.user?.id;
r = await call(O, "GET", "auth/me");
check("登入后看得到自己", ok(r) && r.data.email === "owner@test.com", r);
check("新帐号还没完成第一次设定", ok(r) && !r.data.onboarded, r.data);
r = await call(O, "PATCH", "auth/me", { emoji: "🦊", color: "#ff8fb8", birth_month: 5, birth_day: 20 });
check("选头像、颜色、生日", ok(r), r);
r = await call(O, "POST", "calendars", { name: "The Legend", color: "#2563eb" });
check("建立日历", ok(r) && !!r.data.id, r);
const cal = r.data.id;
r = await call(O, "PATCH", "auth/me", { onboarded: true, tours_seen: ["home"] });
check("完成第一次设定", ok(r), r);
r = await call(O, "GET", "auth/me");
check("重新打开不会再跳第一次设定", ok(r) && r.data.onboarded === true, r.data);

// ---------- 2. 预设资料 ----------
r = await call(O, "GET", "config");
check("打开 App：设定载入", ok(r), r);
const tpl = (r.data.templates || r.data.eventTemplates || []).map((t: any) => t.id);
check("预设有 3 种模板（选片、了解、一般）", ["photo", "sales", "normal"].every((x) => tpl.includes(x)), tpl);
check("自己是日历创建者", r.data.calendarRole === "owner", r.data.calendarRole);
r = await call(O, "GET", "calendars");
check("日历列表有刚建的日历", ok(r) && (r.data.calendars || r.data).some?.((c: any) => c.id === cal), r.data);

// ---------- 3. 新增活动 ----------
r = await call(O, "POST", "events", { title: "", template_id: "normal", start: wall("2027-03-10", "10:00"), end: wall("2027-03-10", "11:00") });
check("没写标题 → 挡下来", r.status === 400, r);
r = await call(O, "POST", "events", { title: "X", start: wall("2027-03-10", "10:00"), end: wall("2027-03-10", "11:00") });
check("没选模板也可以建立", ok(r) && r.data.template_id == null, r);
if (ok(r)) await call(O, "DELETE", `events/${r.data.id}`);
r = await call(O, "POST", "events", { title: "X", template_id: "normal", start: wall("2027-03-10", "11:00"), end: wall("2027-03-10", "10:00") });
check("结束比开始早 → 挡下来", r.status === 400, r);
r = await call(O, "POST", "events", { title: "选片 Amy", template_id: "photo", brand: "Legends", soft: "all_soft", person_id: ownerId, start: wall("2027-03-10", "10:00"), end: wall("2027-03-10", "12:00"), location: "Studio A" });
check("新增选片活动", ok(r) && !!r.data.id, r);
const e1 = r.data.id;
r = await call(O, "POST", "events", { title: "外景", template_id: "normal", all_day: true, start: wall("2027-03-12", "00:00"), end: wall("2027-03-13", "00:00") });
check("新增全天活动", ok(r) && !!r.data.id, r);
const e2 = r.data.id;
await flush();
r = await call(O, "GET", `events?from=${wall("2027-03-01", "00:00")}&to=${wall("2027-04-01", "00:00")}`);
const listed = (Array.isArray(r.data) ? r.data : r.data.events || []).map((e: any) => e.id);
check("月份画面看得到两个活动", ok(r) && listed.includes(e1) && listed.includes(e2), listed);
r = await call(O, "GET", `events/${e1}`);
check("打开活动：资料都在", ok(r) && r.data.title === "选片 Amy" && r.data.location === "Studio A", r.data);

// ---------- 4. 修改活动 ----------
r = await call(O, "PATCH", `events/${e1}`, { title: "选片 Amy（改）", notes: "客人要早到" });
check("修改活动", ok(r), r);
r = await call(O, "GET", `events/${e1}`);
check("修改后打开是新的内容", r.data.title === "选片 Amy（改）" && r.data.notes === "客人要早到", r.data);
r = await call(O, "GET", `events?q=${encodeURIComponent("选片")}`);
check("搜寻找得到", ok(r) && (Array.isArray(r.data) ? r.data : r.data.events || []).some((e: any) => e.id === e1), r.data);

// ---------- 5. 照片、留言 ----------
const f = new FormData(); f.append("text", "今天的照片"); f.append("photos", new Blob([JPG], { type: "image/jpeg" }), "a.jpg");
r = await call(O, "POST", `events/${e1}/posts`, f);
check("上传照片", ok(r), r);
r = await call(O, "GET", `events/${e1}`);
const photosOf = (d: any) => (d.feed || []).filter((x: any) => x.type === "photo");
const ph = photosOf(r.data)[0]?.id;
check("活动里看得到照片", !!ph, r.data.feed);
r = await call(O, "GET", `photos/${ph}/file`);
check("照片是原图（大小一样）", ok(r) && r.data.length === JPG.length, { status: r.status, len: r.data?.length });
const bad = new FormData(); bad.append("photos", new Blob(["hi"], { type: "text/plain" }), "a.txt");
r = await call(O, "POST", `events/${e1}/posts`, bad);
check("不是照片的档案 → 不会存成照片", r.status === 400 || photosOf(r.data).length === 1, r.status);
const heic = new FormData(); heic.append("text", "有字也有照片"); heic.append("photos", new Blob(["xx"], { type: "image/heic" }), "a.heic");
r = await call(O, "POST", `events/${e1}/posts`, heic);
check("不支持的照片格式 → 告诉用户（不会回成功、照片默默不见）", r.status === 400 && /格式不支持|format/i.test(JSON.stringify(r.data)), { status: r.status, data: r.data });
r = await call(O, "POST", `photos/${ph}/comments`, { body: "好看" });
check("在照片留言", ok(r), r);
r = await call(O, "GET", `photos/${ph}/comments`);
check("留言看得到", ok(r) && (Array.isArray(r.data) ? r.data : r.data.comments || []).some((c: any) => c.body === "好看"), r.data);

// ---------- 6. 邀请同事 ----------
r = await call(null, "POST", "auth/signup", { email: "staff@test.com", name: "Staff", password: "abc123!x" });
const S = r.data.token, staffId = r.data.user?.id;
check("同事注册", ok(r) && !!S, r);
r = await call(S, "GET", `events/${e1}`);
check("还没加入：看不到活动", r.status >= 400, r.status);
r = await call(O, "POST", `calendars/${cal}/invite`, { email: "staff@test.com", role: "editor" });
check("邀请同事（可以编辑）", ok(r) && !!r.data.token, r);
const inv = r.data.token;
r = await call(S, "POST", `join/${inv}`);
check("同事按邀请连结加入", ok(r), r);
await flush();
r = await call(S, "GET", `events/${e1}`);
check("加入后看得到活动和照片", ok(r) && photosOf(r.data).length === 1, r.data.feed);
r = await call(S, "POST", `photos/${ph}/comments`, { body: "收到" });
check("同事留言", ok(r), r);
await flush();
r = await call(O, "GET", "activity");
check("创建者在最新动态看到同事的动作", ok(r) && (Array.isArray(r.data) ? r.data : r.data.items || []).length > 0, r.data);
r = await call(O, "GET", `calendars/${cal}/people`);
check("成员列表有两个人", ok(r) && (Array.isArray(r.data) ? r.data : r.data.people || []).length >= 2, r.data);

// ---------- 7. 只能看的同事 ----------
r = await call(null, "POST", "auth/signup", { email: "viewer@test.com", name: "Viewer", password: "abc123!x" });
const V = r.data.token;
r = await call(O, "POST", `calendars/${cal}/invite`, { email: "viewer@test.com", role: "viewer" });
await call(V, "POST", `join/${r.data.token}`);
await flush();
r = await call(V, "GET", `events/${e1}`);
check("只能看的同事：看得到", ok(r), r.status);
r = await call(V, "PATCH", `events/${e1}`, { title: "乱改" });
check("只能看的同事：不能改", r.status === 403, r);
r = await call(V, "DELETE", `events/${e1}`);
check("只能看的同事：不能删", r.status === 403, r);
r = await call(V, "POST", `calendars/${cal}/invite`, { email: "x@test.com" });
check("只能看的同事：不能邀请人", r.status === 403, r);

// ---------- 8. 删除、回收站、复原 ----------
r = await call(O, "DELETE", `events/${e2}`);
check("删除活动", ok(r), r);
await flush();
r = await call(O, "GET", `events/${e2}`);
check("删除后打不开", r.status === 404 || r.data?.deleted_at, r.status);
r = await call(O, "GET", "trash");
const trash = Array.isArray(r.data) ? r.data : r.data.items || [];
const ti = trash.find((t: any) => t.id === e2 || t.event_id === e2 || t.title === "外景");
check("回收站里有它", ok(r) && !!ti, r.data);
r = await call(O, "POST", `trash/${ti?.id}/restore`);
check("从回收站复原", ok(r), r);
await flush();
r = await call(O, "GET", `events/${ti?.event_id ?? ti?.id}`);
check("复原后又打得开", ok(r) && r.data.title === "外景", r.data);

// ---------- 9. 改密码、重新登入 ----------
r = await call(O, "POST", "auth/password", { oldPassword: "wrong!x1", newPassword: "abc123!y" });
check("原密码错 → 不能改", r.status === 400, r.status);
r = await call(O, "POST", "auth/password", { oldPassword: "abc123!x", newPassword: "abc123!y" });
check("改密码", ok(r), r);
r = await call(null, "POST", "auth/login", { email: "owner@test.com", password: "abc123!x" });
check("旧密码不能登入", r.status >= 400, r.status);
r = await call(null, "POST", "auth/login", { email: "owner@test.com", password: "abc123!y" });
check("新密码可以登入", ok(r) && !!r.data.token, r);
r = await call("abc", "GET", "auth/me");
check("假的登入凭证 → 被拒绝", r.status === 401, r.status);

await db.end();
await Deno.remove(dir, { recursive: true });
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
Deno.exit(fails ? 1 : 0);
