// 重复活动：建立（每天 / 每周 / 每月 / 每年）、补上以后的（到 3 年后的年底）、只改这个 / 这个和以后的 / 全部、删除、改重复设定
// TEST_DB_URL=postgres://... deno run -A --config supabase/functions/api/deno.json test/repeat.test.ts
import pg from "pg";
Deno.env.set("API_BASE", "http://localhost:8081");
Deno.env.set("ADMIN_EMAILS", "");
const { handle } = await import("../supabase/functions/api/index.ts");
const rep = await import("../supabase/functions/api/lib/repeat.mts");

const db = new pg.Client({ connectionString: Deno.env.get("TEST_DB_URL") });
await db.connect();
await db.query("TRUNCATE users, events, kv, calendars, activity, event_series RESTART IDENTITY CASCADE");

let fails = 0;
const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)}`); if (!ok) fails++; };
const flush = () => Promise.all(((globalThis as any).__pending ??= []).splice(0));
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await handle(new Request(`http://localhost/api/${path}`, {
    method, headers: { "content-type": "application/json", "x-lang": "zh", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json().catch(() => null) as any };
}
const tz = "Asia/Kuala_Lumpur";

// ---------- 1. 规则 → 日期 ----------
const s = (o: any) => ({ every: 1, weekdays: null, monthly_by: null, until_date: null, exdates: [], ...o });
let d = rep.expand(s({ freq: "weekly", first_date: "2027-12-16" }), "2027-12-16", "2028-01-20");
check("weekly Thursday", d.join() === "2027-12-16,2027-12-23,2027-12-30,2028-01-06,2028-01-13,2028-01-20", d);
d = rep.expand(s({ freq: "weekly", every: 2, weekdays: [1, 3], first_date: "2026-12-14" }), "2026-12-14", "2027-01-15");
check("every 2 weeks Mon + Wed", d.join() === "2026-12-14,2026-12-16,2026-12-28,2026-12-30,2027-01-11,2027-01-13", d);
d = rep.expand(s({ freq: "monthly", monthly_by: "nth", first_date: "2026-12-28" }), "2026-12-28", "2027-04-30"); // 第 4 个星期一
check("monthly 4th Monday", d.join() === "2026-12-28,2027-01-25,2027-02-22,2027-03-22,2027-04-26", d);
d = rep.expand(s({ freq: "monthly", monthly_by: "nth", nth: [[-1, 1]], first_date: "2026-12-28" }), "2026-12-28", "2027-03-31");
check("monthly last Monday", d.join() === "2026-12-28,2027-01-25,2027-02-22,2027-03-29", d);
d = rep.expand(s({ freq: "monthly", monthly_by: "nth", nth: [[1, 0], [3, 3]], first_date: "2026-12-06" }), "2026-12-06", "2027-01-31");
check("monthly 1st Sunday + 3rd Wednesday", d.join() === "2026-12-06,2026-12-16,2027-01-03,2027-01-20", d);
d = rep.expand(s({ freq: "monthly", monthdays: [6, 20], first_date: "2026-12-06" }), "2026-12-06", "2027-01-31");
check("monthly on 6 and 20", d.join() === "2026-12-06,2026-12-20,2027-01-06,2027-01-20", d);
d = rep.expand(s({ freq: "monthly", every: 2, monthly_by: "nth", nth: [[5, 4]], first_date: "2026-12-31" }), "2026-12-31", "2027-12-31");
check("every 2 months 5th Thursday (skips months without one)", d.join() === "2026-12-31,2027-04-29,2027-12-30", d);
d = rep.expand(s({ freq: "monthly", first_date: "2027-01-31" }), "2027-01-31", "2027-06-30");
check("monthly on the 31st skips short months", d.join() === "2027-01-31,2027-03-31,2027-05-31", d);
d = rep.expand(s({ freq: "yearly", first_date: "2028-02-29" }), "2028-02-29", "2033-01-01");
check("yearly 29 Feb → 28 Feb in other years", d.join() === "2028-02-29,2029-02-28,2030-02-28,2031-02-28,2032-02-29", d);
d = rep.expand(s({ freq: "daily", every: 3, first_date: "2027-01-01", until_date: "2027-01-10", exdates: ["2027-01-04"] }), "2027-01-01", "2027-02-01");
check("every 3 days, until, one deleted", d.join() === "2027-01-01,2027-01-07,2027-01-10", d);
let bad = false; try { rep.cleanRule({ freq: "hourly" }); } catch { bad = true; }
check("bad rule refused", bad);

// ---------- 2. 建立 ----------
const boss = (await call(null, "POST", "auth/signup", { email: "boss@test.com", name: "TLW", password: "abc123!" })).data;
const B = boss.token;
await call(B, "PATCH", "auth/me", { emoji: "🦊", color: "#ff8fb8" });
const cal = (await call(B, "POST", "calendars", { name: "The Legend" })).data;
await call(B, "PATCH", "auth/me", { onboarded: true });
const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
// 下一个星期四
const next = (dw: number) => { let x = rep.addDays(today, 1); while (new Date(x + "T00:00:00Z").getUTCDay() !== dw) x = rep.addDays(x, 1); return x; };
const thu = next(4);
const wall = (ymd: string, hm: string) => new Date(`${ymd}T${hm}:00+08:00`).toISOString();
let r = await call(B, "POST", "events", { title: "全体集会", template_id: "normal", start: wall(thu, "18:00"), end: wall(thu, "19:00"), notes: "6PM", repeat: { freq: "weekly" } });
check("create weekly", r.status === 200 && r.data.series_id, r);
const first = r.data;
await flush();
const rows = async (sid?: number) => (await db.query(`SELECT id, title, notes, series_date::text AS d, to_char(start AT TIME ZONE $1, 'HH24:MI') AS st, to_char("end" AT TIME ZONE $1, 'HH24:MI') AS et
  FROM events WHERE deleted_at IS NULL AND ($2::int IS NULL OR series_id = $2) AND series_id IS NOT NULL ORDER BY start`, [tz, sid ?? null])).rows;
let ev = await rows(first.series_id);
const endY = `${Number(today.slice(0, 4)) + 3}-12-31`;
check("Thursdays made up to 31 Dec three years ahead", ev.at(-1).d <= endY && rep.addDays(ev.at(-1).d, 7) > endY && ev.length >= 150, [ev.length, ev.at(-1).d]);
check("all Thursdays 18:00–19:00, same title/notes", ev.every((x: any) => new Date(x.d + "T00:00:00Z").getUTCDay() === 4 && x.st === "18:00" && x.et === "19:00" && x.title === "全体集会" && x.notes === "6PM"), ev.slice(0, 3));
r = await call(B, "GET", `events/${ev[1].id}`);
check("detail shows repeat", r.data.repeat?.freq === "weekly" && r.data.repeat.until_date === null, r.data.repeat);

// ---------- 3. 改 ----------
r = await call(B, "PATCH", `events/${ev[2].id}`, { title: "只改这个", scope: "one" });
ev = await rows(first.series_id);
check("edit only this one", ev[2].title === "只改这个" && ev[1].title === "全体集会" && ev[3].title === "全体集会", ev.slice(0, 4).map((x: any) => x.title));
r = await call(B, "PATCH", `events/${ev[4].id}`, { title: "以后的", scope: "following" });
await flush();
ev = await rows(first.series_id);
check("edit this and following: earlier unchanged", ev[3].title === "全体集会" && ev[4].title === "以后的" && ev.at(-1).title === "以后的" && ev[2].title === "只改这个", ev.slice(0, 6).map((x: any) => x.title));
r = await call(B, "PATCH", `events/${ev[1].id}`, { notes: "新备注", scope: "all" });
await flush();
ev = await rows(first.series_id);
check("edit all (notes): every one gets notes, own titles kept", ev.every((x: any) => x.notes === "新备注") && ev[2].title === "只改这个" && ev[4].title === "以后的", ev.slice(0, 5));
r = await call(B, "PATCH", `events/${ev[9].id}`, { start: wall(ev[9].d, "19:00"), end: wall(ev[9].d, "20:30"), scope: "following" });
await flush();
ev = await rows(first.series_id);
check("time change following: 19:00–20:30 from #10, 18:00 before", ev[8].st === "18:00" && ev[9].st === "19:00" && ev[9].et === "20:30" && ev.at(-1).st === "19:00" && ev.at(-1).et === "20:30" && ev.at(-1).d === rep.addDays(ev[9].d, 7 * (ev.length - 10)), [ev[8], ev[9], ev.at(-1)]);

// ---------- 4. 删除 ----------
const n0 = ev.length;
const del6 = ev[5];
r = await call(B, "DELETE", `events/${del6.id}?scope=one`);
await flush();
ev = await rows(first.series_id);
check("delete only this one", ev.length === n0 - 1 && !ev.some((x: any) => x.d === del6.d), ev.length);
// 排程重新补（假装还没建立）→ 删掉的那天不会回来
await db.query("UPDATE event_series SET generated_to = first_date WHERE id = $1", [first.series_id]);
await rep.extendAll(async () => tz);
ev = await rows(first.series_id);
check("re-extend does not bring deleted day back or duplicate", ev.length === n0 - 1 && !ev.some((x: any) => x.d === del6.d), ev.length);
const cut = ev[18];
r = await call(B, "DELETE", `events/${cut.id}?scope=following`);
await flush();
ev = await rows(first.series_id);
check("delete this and following", ev.length === 18 && ev.at(-1).d < cut.d, ev.length);
await db.query("UPDATE event_series SET generated_to = first_date WHERE id = $1", [first.series_id]);
await rep.extendAll(async () => tz);
check("ended series not extended again", (await rows(first.series_id)).length === 18);
r = await call(B, "GET", `events/${ev[3].id}`);
check("detail shows until date", r.data.repeat?.until_date === rep.addDays(cut.d, -1), r.data.repeat);
const act = (await db.query("SELECT event_ids FROM activity WHERE action = 'event_deleted' ORDER BY id DESC LIMIT 1")).rows[0];
check("activity lists all deleted ones", act.event_ids?.length > 1, act);

// ---------- 5. 改重复设定（这个和以后的）----------
const pivot = ev[7];
r = await call(B, "PATCH", `events/${pivot.id}`, { scope: "following", repeat: { freq: "monthly", monthly_by: "nth", nth: [[1, 9], [9, 1]] } });
await flush();
const newSid = (await db.query("SELECT series_id FROM events WHERE id = $1", [pivot.id])).rows[0].series_id;
const oldLeft = await rows(first.series_id), nw = await rows(newSid);
check("change rule: old series stops before", oldLeft.length === 7 && oldLeft.at(-1).d < pivot.d, oldLeft.length);
check("change rule: new monthly series starts here", newSid !== first.series_id && nw[0].id === pivot.id && nw.length >= 30 && nw.at(-1).d <= endY && nw.every((x: any) => new Date(x.d + "T00:00:00Z").getUTCDay() === new Date(pivot.d + "T00:00:00Z").getUTCDay()), nw.map((x: any) => x.d));
// 不重复了
r = await call(B, "PATCH", `events/${pivot.id}`, { scope: "following", repeat: null });
await flush();
check("stop repeating: only this one left", (await rows(newSid)).length === 0 && (await db.query("SELECT series_id FROM events WHERE id = $1", [pivot.id])).rows[0].series_id === null);

// ---------- 6. 普通活动 → 改成重复；全天、每年；有结束日期 ----------
const one = (await call(B, "POST", "events", { title: "Yee Ching 生日", template_id: "normal", all_day: true, start: wall(rep.addDays(today, 5), "00:00") })).data;
check("normal event not in a series", !one.series_id, one);
r = await call(B, "PATCH", `events/${one.id}`, { repeat: { freq: "yearly" } });
await flush();
const yr = (await db.query("SELECT series_id FROM events WHERE id = $1", [one.id])).rows[0].series_id;
const yrs = await rows(yr);
check("now yearly (to 31 Dec three years ahead), all day", yr && yrs.at(-1).d.slice(0, 4) === endY.slice(0, 4) && yrs[1].d === `${Number(yrs[0].d.slice(0, 4)) + 1}${yrs[0].d.slice(4)}` && yrs[1].st === "00:00", yrs);
r = await call(B, "POST", "events", { title: "短期", template_id: "normal", start: wall(next(1), "10:00"), end: wall(next(1), "11:00"), repeat: { freq: "daily", until_date: rep.addDays(next(1), 4) } });
await flush();
check("daily with end date → 5 events", (await rows(r.data.series_id)).length === 5);
r = await call(B, "POST", "events", { title: "坏", template_id: "normal", start: wall(next(1), "10:00"), repeat: { freq: "daily", until_date: rep.addDays(next(1), -3) } });
check("end date before start refused, nothing left behind", r.status === 400 && (await db.query("SELECT 1 FROM events WHERE title = '坏' AND deleted_at IS NULL")).rowCount === 0, r);
// 已经有的一模一样的活动 → 算进重复，不会变两份；不要的日期不建立
const mon = next(1);
for (const k of [1, 2, 3]) await call(B, "POST", "events", { title: "SHOP CLOSED", template_id: "normal", all_day: true, start: wall(rep.addDays(mon, 7 * k), "00:00") });
r = await call(B, "POST", "events", { title: "SHOP CLOSED", template_id: "normal", all_day: true, start: wall(mon, "00:00"), repeat: { freq: "weekly", exdates: [rep.addDays(mon, 28)] } });
await flush();
const sc = await rows(r.data.series_id);
const loose = (await db.query("SELECT count(*)::int AS n FROM events WHERE title = 'SHOP CLOSED' AND deleted_at IS NULL AND series_id IS NULL")).rows[0].n;
check("existing same events adopted, no duplicates, excluded date skipped", loose === 0 && sc.length >= 150 && new Set(sc.map((x: any) => x.d)).size === sc.length && !sc.some((x: any) => x.d === rep.addDays(mon, 28)) && sc.some((x: any) => x.d === rep.addDays(mon, 21)), { loose, n: sc.length });

// 全部删掉
r = await call(B, "DELETE", `events/${yrs[1].id}?scope=all`);
check("delete all", (await rows(yr)).length === 0);

await db.end();
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
Deno.exit(fails ? 1 : 0);
