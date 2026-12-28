// 服务状态检查：只看 App 用到的部分（Cloudflare 只看 R2、GitHub 只看 Pages）；新问题寄一次、修好了再寄一次；
// 读不到状态页时不会误寄「已恢复」；资料库 / 照片空间到 80% 寄信；/api/health 不用登录、只给标题。
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/health.test.ts
Deno.env.set("MAIL_TEST", "1");
const { checkHealth, healthDue, publicHealth, problemsFrom, SOURCES } = await import("../supabase/functions/api/lib/health.mts");
const { testOutbox } = await import("../supabase/functions/api/lib/mail.mts");
const db = await import("../supabase/functions/api/lib/db.mts");
const { handle } = await import("../supabase/functions/api/index.ts");

let pass = 0, fail = 0;
const ok = (c: unknown, m: string) => { if (c) { pass++; console.log("✅", m); } else { fail++; console.log("❌", m); } };

const NOW = Date.parse("2027-01-10T04:00:00Z");
const empty = { status: { indicator: "none" }, incidents: [], scheduled_maintenances: [] };
let pages: Record<string, any> = {};
const fetcher = async (url: string) => { const v = pages[url]; if (v instanceof Error) throw v; return v ?? empty; };
const [SB, CF, GH] = SOURCES.map((s) => s.url);
const inc = (id: string, name: string, comps: string[] = [], impact = "major") => ({ id, name, impact, created_at: "2027-01-10T03:00:00Z", shortlink: `https://stspg.io/${id}`, components: comps.map((n) => ({ name: n })) });
const maint = (id: string, name: string, status: string, start: string, comps: string[] = []) => ({ id, name, status, scheduled_for: start, scheduled_until: "2027-01-20T00:00:00Z", components: comps.map((n) => ({ name: n })) });

await db.setKv("health", null); await db.setKv("alerts_sent", {});

// 1. 只挑出相关的
const cf = problemsFrom(SOURCES[1], { incidents: [inc("a", "Issues in Frankfurt datacenter"), inc("b", "R2 elevated errors"), inc("c", "Delays", ["R2"])], scheduled_maintenances: [maint("m1", "SIN datacenter", "scheduled", "2027-01-11T00:00:00Z")] }, NOW);
ok(cf.length === 2 && cf.every((p) => p.id !== "Cloudflare:a"), "Cloudflare: only R2 problems count");
const gh = problemsFrom(SOURCES[2], { incidents: [inc("x", "Actions delays", ["Actions"]), inc("y", "Degraded", ["Pages"])], scheduled_maintenances: [] }, NOW);
ok(gh.length === 1 && gh[0].id === "GitHub:y", "GitHub: only Pages problems count");
const sbm = problemsFrom(SOURCES[0], { incidents: [], scheduled_maintenances: [maint("near", "DB upgrade", "scheduled", "2027-01-11T00:00:00Z"), maint("far", "Later", "scheduled", "2027-03-01T00:00:00Z"), maint("done", "Old", "completed", "2027-01-09T00:00:00Z")] }, NOW);
ok(sbm.length === 1 && sbm[0].id === "Supabase:near", "Supabase: maintenance within 3 days only");

// 2. 新问题 → 寄一次
pages = { [SB]: { incidents: [inc("s1", "Edge Functions errors")], scheduled_maintenances: [] } };
let r = await checkHealth(fetcher, NOW);
ok(r.problems.length === 1 && testOutbox.length === 1 && /Supabase/.test(testOutbox[0].subject) && testOutbox[0].to[0] === "szeyinkeow@gmail.com", "New Supabase problem → one email to the alert address");
r = await checkHealth(fetcher, NOW + 900_000);
ok(testOutbox.length === 1, "Same problem 15 min later → no second email");

// 3. 读不到状态页 → 不会误寄「已恢复」
pages = { [SB]: new Error("timeout") };
r = await checkHealth(fetcher, NOW + 1800_000);
ok(testOutbox.length === 1 && r.problems.length === 1, "Status page unreachable → keeps the problem, no 'fixed' email");

// 4. 修好了 → 寄一次
pages = {};
r = await checkHealth(fetcher, NOW + 2700_000);
ok(testOutbox.length === 2 && /Fixed/.test(testOutbox[1].subject) && r.problems.length === 0, "Problem gone → one 'Fixed' email");
r = await checkHealth(fetcher, NOW + 3600_000);
ok(testOutbox.length === 2, "Still fine → no more email");

// 5. 公开的 /api/health：不用登录，只给标题；预定的维修不显示，正在维修才显示
pages = { [CF]: { incidents: [inc("r2", "R2 degraded")], scheduled_maintenances: [] }, [SB]: { incidents: [], scheduled_maintenances: [maint("p", "Planned", "scheduled", "2027-01-11T00:00:00Z")] } };
await checkHealth(fetcher, NOW + 4500_000);
const res = await handle(new Request("http://x/functions/v1/api/health"));
const body = await res.json();
ok(res.status === 200 && body.problems.length === 1 && body.problems[0].svc === "Cloudflare" && Object.keys(body.problems[0]).sort().join() === "id,impact,name,svc,url", "/api/health without login: only the live problem, only public fields");
ok(testOutbox.filter((m) => /Maintenance planned/.test(m.subject)).length === 1, "Planned maintenance → one email (not shown in the app)");
const ph = await publicHealth();
ok(ph.checked && ph.problems.length === 1, "publicHealth reads the saved result");

// 6. 资料库到 80% → 寄信（把上限调小来测）
Deno.env.set("DB_LIMIT_MB", String(Math.max(1, Math.floor((await db.databaseBytes()) / 1048576 / 0.85))));
const before = testOutbox.length;
await checkHealth(fetcher, NOW + 5400_000);
ok(testOutbox.length === before + 1 && /Database (8|9)\d%/.test(testOutbox.at(-1)!.subject), "Database at 80%+ → email");
await checkHealth(fetcher, NOW + 6300_000);
ok(testOutbox.length === before + 1, "Database warning not repeated within a week");
Deno.env.delete("DB_LIMIT_MB");

// 7. 平常半天一次；有问题每 15 分钟
pages = {}; await checkHealth(fetcher, NOW + 7200_000);
ok(!(await healthDue(NOW + 7200_000 + 900_000)), "No problem → not due 15 min later");
ok(await healthDue(NOW + 7200_000 + 12 * 3600_000), "No problem → due after 12 hours");
pages = { [SB]: { incidents: [inc("s9", "Database errors")], scheduled_maintenances: [] } };
await checkHealth(fetcher, NOW + 9000_000);
ok(await healthDue(NOW + 9000_000 + 900_000), "Problem → due again after 15 min");

// 8. 信里写原因、影响的部分、App 会不会受影响、怎么解决；App 没用到的部分坏了 → 不给用户看
await db.setKv("health", null); testOutbox.length = 0;
const upd = (body: string, at: string) => ({ body, created_at: at });
pages = { [SB]: { incidents: [{ ...inc("dash", "Customer Login Issues", ["Dashboard", "Auth"], "minor"), incident_updates: [upd("Old note", "2027-01-10T03:01:00Z"), upd("Some users cannot log in to the dashboard.", "2027-01-10T03:20:00Z")] }], scheduled_maintenances: [] } };
await checkHealth(fetcher, NOW + 20000_000);
let m0 = testOutbox.at(-1)!;
ok(/App OK/.test(m0.subject) && /原因：Some users cannot log in to the dashboard\./.test(m0.text) && /影响的部分：Dashboard、Auth/.test(m0.text) && /App 会受影响吗：不会/.test(m0.text) && /Reference：Supabase 官方网站（https:\/\/status\.supabase\.com）/.test(m0.text) && /解决方法：不用做什么/.test(m0.text), "Email: latest reason, parts, App not affected, what to do");
ok((await publicHealth()).problems.length === 0, "Part the app doesn't use → users don't see the maintenance notice");
pages = { [SB]: { incidents: [{ ...inc("ef", "Elevated errors", ["Edge Functions"]), incident_updates: [upd("Investigating errors on Edge Functions in ap-southeast-1.", "2027-01-10T03:05:00Z")] }], scheduled_maintenances: [] } };
await checkHealth(fetcher, NOW + 20900_000);
m0 = testOutbox.filter((m) => /Elevated|App affected/.test(m.subject + m.text)).at(-1)!;
ok(/App affected/.test(m0.subject) && /App 会受影响吗：会/.test(m0.text) && /等 Supabase 修好/.test(m0.text), "Part the app uses → 'App affected' with how to cope");
ok((await publicHealth()).problems.length === 1, "…and users see the notice");
pages = {}; await checkHealth(fetcher, NOW + 21800_000);
m0 = testOutbox.filter((m) => /Fixed/.test(m.subject)).at(-1)!;
ok(/原因：Investigating errors/.test(m0.text) && /问题持续/.test(m0.text), "'Fixed' email repeats the reason and how long it lasted");

// 9. cron 要 cron key
const bad = await handle(new Request("http://x/api/cron/health", { method: "POST", headers: { "x-cron-key": "nope" } }));
ok(bad.status === 403, "Cron health needs the cron key");

console.log(`\n${pass} passed, ${fail} failed`);

Deno.exit(fail ? 1 : 0);
