// 重复活动：规则 → 日期；建立 / 补上未来的活动；改「这个和以后的 / 全部」；删除
// 每一次都是一个普通活动（有自己的留言、照片），所以 Google 那边也是一个一个的活动
import * as db from "./db.mts";
import { wallToUtc } from "./time.mts";

export type Rule = { freq: "daily" | "weekly" | "monthly" | "yearly"; every: number; weekdays: number[] | null; monthly_by: "date" | "nth" | null; monthdays: number[] | null; nth: number[][] | null; until_date: string | null; exdates?: string[] };
const FREQS = ["daily", "weekly", "monthly", "yearly"];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

// ---------- 日期小工具（"YYYY-MM-DD"，不管时区） ----------
const parts = (ymd: string) => ymd.split("-").map(Number) as [number, number, number];
const utcOf = (ymd: string) => { const [y, m, d] = parts(ymd); return Date.UTC(y, m - 1, d); };
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => fmt(utcOf(ymd) + n * 86400_000);
const diffDays = (a: string, b: string) => Math.round((utcOf(b) - utcOf(a)) / 86400_000);
const dow = (ymd: string) => new Date(utcOf(ymd)).getUTCDay(); // 0 = 星期日
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m = 1..12
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const mondayOf = (ymd: string) => addDays(ymd, -((dow(ymd) + 6) % 7));

/** 某时区的当地日期 / 时间 */
export function localYmd(at: string | Date, tz: string) {
  return new Date(at).toLocaleDateString("en-CA", { timeZone: tz });
}
function localHm(at: string | Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

/** App 送来的重复设定 → 规则（不重复 → null）；不正确就报错 */
export function cleanRule(r: any): Rule | null {
  if (!r || !r.freq || r.freq === "none") return null;
  if (!FREQS.includes(r.freq)) throw new Error("无效的重复设定");
  const every = r.every == null || r.every === "" ? 1 : Number(r.every);
  if (!Number.isInteger(every) || every < 1 || every > 99) throw new Error("重复间隔要在 1 到 99 之间");
  let weekdays: number[] | null = null;
  if (r.freq === "weekly" && Array.isArray(r.weekdays) && r.weekdays.length) {
    const w = [...new Set<number>(r.weekdays.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    weekdays = w.length ? w : null;
  }
  const monthly_by = r.freq === "monthly" ? (r.monthly_by === "nth" ? "nth" : "date") : null;
  // 每月指定日期（可以几天）/ 星期和周（可以几组，-1 = 最后一个）
  let monthdays: number[] | null = null, nth: number[][] | null = null;
  if (monthly_by === "date" && Array.isArray(r.monthdays) && r.monthdays.length) {
    const m = [...new Set<number>(r.monthdays.map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 31).sort((a, b) => a - b);
    monthdays = m.length ? m : null;
  }
  if (monthly_by === "nth" && Array.isArray(r.nth) && r.nth.length) {
    const seen = new Set<string>(), m: number[][] = [];
    for (const p of r.nth) {
      const n = Number(p?.[0]), w = Number(p?.[1]);
      if (![1, 2, 3, 4, 5, -1].includes(n) || !Number.isInteger(w) || w < 0 || w > 6 || seen.has(`${n},${w}`)) continue;
      seen.add(`${n},${w}`); m.push([n, w]);
    }
    nth = m.length ? m.slice(0, 10) : null;
  }
  const until = r.until_date ?? r.until ?? null;
  if (until && !YMD.test(String(until))) throw new Error("重复结束日期不正确");
  // 不要的日期（例如从 TimeTree 搬过来时，TimeTree 删掉的那几次）
  const exdates = Array.isArray(r.exdates) ? [...new Set<string>(r.exdates.map(String))].filter((d) => YMD.test(d)).slice(0, 500) : [];
  return { freq: r.freq, every, weekdays, monthly_by, monthdays, nth, until_date: until ? String(until) : null, ...(exdates.length ? { exdates } : {}) };
}
const ruleOfSeries = (s: any): Rule => ({  freq: s.freq, every: s.every, weekdays: s.weekdays ?? null, monthly_by: s.monthly_by ?? null, monthdays: s.monthdays ?? null, nth: s.nth ?? null, until_date: s.until_date ?? null });
const sameRule = (a: Rule, b: Rule) => JSON.stringify(ruleOfSeries(a)) === JSON.stringify(ruleOfSeries(b));

/** 这一天是不是这组重复的其中一次 */
function hits(s: { freq: string; every: number; weekdays: number[] | null; monthly_by: string | null; monthdays?: number[] | null; nth?: number[][] | null; first_date: string }, d: string) {
  const f = s.first_date, every = s.every || 1;
  if (d < f) return false;
  const [fy, fm, fd] = parts(f), [y, m, day] = parts(d);
  if (s.freq === "daily") return diffDays(f, d) % every === 0;
  if (s.freq === "weekly") {
    const days = s.weekdays?.length ? s.weekdays : [dow(f)];
    return days.includes(dow(d)) && Math.floor(diffDays(mondayOf(f), d) / 7) % every === 0;
  }
  if (s.freq === "monthly") {
    if (((y - fy) * 12 + (m - fm)) % every !== 0) return false;
    if (s.monthly_by === "nth") {
      const pairs = s.nth?.length ? s.nth : [[Math.ceil(fd / 7), dow(f)]];
      return pairs.some(([n, w]) => dow(d) === w && (n === -1 ? day + 7 > dim(y, m) : Math.ceil(day / 7) === n));
    }
    return (s.monthdays?.length ? s.monthdays : [fd]).includes(day); // 这个月没有这一天（例如 31 号）→ 跳过
  }
  // 每年：2 月 29 日 → 不是闰年就 2 月 28 日
  if ((y - fy) % every !== 0 || m !== fm) return false;
  if (fm === 2 && fd === 29 && !isLeap(y)) return day === 28;
  return day === fd;
}
/** from ~ to（含）之间的每一次（已经结束 / 删掉的日期不算） */
export function expand(s: any, from: string, to: string) {
  const out: string[] = [];
  const end = s.until_date && s.until_date < to ? s.until_date : to;
  const ex = new Set(s.exdates || []);
  for (let d = from < s.first_date ? s.first_date : from; d <= end; d = addDays(d, 1)) if (hits(s, d) && !ex.has(d)) out.push(d);
  return out;
}

/** 活动 → 以后新补的活动要照的样子 */
export function tplOf(e: any, tz: string) {
  const days = e.all_day && e.end ? Math.max(1, diffDays(localYmd(e.start, tz), localYmd(e.end, tz)) + 1) : 1;
  return {
    title: e.title, notes: e.notes ?? null, label: e.label ?? null, label_id: e.label_id ?? null, template_id: e.template_id ?? null,
    brand: e.brand ?? null, soft: e.soft ?? null, sales_type: e.sales_type ?? null, person_id: e.person_id ?? null, extra: e.extra ?? null,
    remind: e.remind === undefined ? true : !!e.remind, location: e.location ?? null, url: e.url ?? null, reminders: e.reminders ?? null, time_zone: e.time_zone ?? null, member_id: e.member_id ?? null, created_by: e.created_by ?? null, created_by_id: e.created_by_id ?? null,
    all_day: !!e.all_day, hm: e.all_day ? null : localHm(e.start, tz),
    dur: !e.all_day && e.end ? Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60000) : null, days,
  };
}
/** 某一天的开始 / 结束时间（全天：当地午夜；跨几天的全天：最后一天 23:59） */
export function timesFor(t: any, ymd: string, tz: string) {
  if (t.all_day) {
    const start = wallToUtc(ymd, 0, 0, tz).toISOString();
    return { start, end: t.days > 1 ? wallToUtc(addDays(ymd, t.days - 1), 23, 59, tz).toISOString() : null };
  }
  const [h, mi] = String(t.hm || "00:00").split(":").map(Number);
  const s = wallToUtc(ymd, h, mi, tz);
  return { start: s.toISOString(), end: t.dur != null ? new Date(s.getTime() + t.dur * 60000).toISOString() : null };
}
// 先建立到多久以后：每天 90 天；每周 / 每月 / 每年 → 3 年后的年底（例如 2026 年 → 建立到 2029-12-31；到了 2027 年就自动补到 2030-12-31）
export const horizonOf = (freq: string, tz: string) => {
  const today = localYmd(new Date(), tz);
  return freq === "daily" ? addDays(today, 90) : `${Number(today.slice(0, 4)) + 3}-12-31`;
};

/** 补上还没有的活动（到 horizonOf）→ 新活动 id（要同步到 Google） */
export async function extend(seriesId: number, tz: string, max = 400) {
  const s: any = await db.getSeries(seriesId);
  if (!s) return [];
  const horizon = horizonOf(s.freq, tz);
  const from = s.generated_to ? addDays(s.generated_to, 1) : s.first_date;
  const made: number[] = [];
  let last = s.generated_to;
  for (const d of expand(s, from, horizon)) {
    if (made.length >= max) break; // 一次不要建太多，下一轮再补
    const { start, end } = timesFor(s.tpl, d, tz);
    const id = await db.insertOccurrence(s.id, s.calendar_id, s.tpl, d, start, end);
    if (id) made.push(id);
    last = d;
  }
  if (made.length < max) last = horizon;
  if (last && last !== s.generated_to) await db.setSeriesGenerated(s.id, last);
  return made;
}

/** 把这个活动变成重复的第一次，建立以后的活动 → 新活动 id */
export async function startSeries(eventId: number, rule: Rule, tz: string, userId: number | null) {
  const e: any = await db.getEvent(eventId);
  if (!e) return [];
  const first = localYmd(e.start, tz);
  if (rule.until_date && rule.until_date < first) throw new Error("重复结束日期不能早于活动日期");
  const sid = await db.createSeries({ calendar_id: e.calendar_id ?? null, ...rule, first_date: first, tpl: tplOf(e, tz), created_by_id: userId });
  await db.setEventSeries(eventId, sid, first);
  await db.setSeriesGenerated(sid, first);
  return extend(sid, tz);
}

/** 活动详情里显示的重复设定（已经停掉的就没有） */
export async function ruleFor(e: any) {
  if (!e?.series_id) return null;
  const s: any = await db.getSeries(e.series_id);
  if (!s || (s.until_date && e.series_date && s.until_date < e.series_date)) return null;
  return { ...ruleOfSeries(s), first_date: s.first_date };
}

// 改了哪些：只把有改的栏位套用到其他次（每一次自己改过的其他栏位不会被盖掉）
const FIELDS = ["title", "notes", "label", "label_id", "template_id", "brand", "soft", "sales_type", "person_id", "extra", "remind", "location", "url", "reminders", "time_zone"];
const TIME_KEYS = ["all_day", "hm", "dur", "days"];

/**
 * 改重复活动「这个和以后的」/「全部」（这一个已经照平常改好了：old = 改之前，now = 改之后）
 * - 改了重复设定或日期 → 从这一天开始变成一组新的重复（以后的旧活动放进回收站）
 * - 其他 → 把有改的栏位套用到以后的（或全部）活动
 * 回传：要同步到 Google 的活动、要从 Google 删掉的对应
 */
export async function applyToSeries(o: { old: any; now: any; scope: "following" | "all"; rule: Rule | null | undefined; tz: string; who: string | null; userId: number | null }) {
  const { old, now, tz } = o;
  const s: any = await db.getSeries(old.series_id);
  const out = { sync: [] as number[], gone: [] as any[] };
  if (!s) return out;
  const date = old.series_date || localYmd(old.start, tz);
  const ruleChanged = o.rule !== undefined && (o.rule === null || !sameRule(s, o.rule));
  const moved = localYmd(now.start, tz) !== date;
  if (ruleChanged || moved) {
    // 「全部」+ 改规则：从这一组的第一次开始算（之前的照旧，因为它们可能有留言和照片）→ 一样从这一天开始
    for (const x of await db.seriesEvents(s.id, addDays(date, 1))) {
      out.gone.push(...((await db.listEventGoogle(x.id)) as any[]));
      await db.deleteEvent(x.id, o.userId);
    }
    await db.setSeriesUntil(s.id, addDays(date, -1));
    await db.setEventSeries(now.id, null, null);
    const r = o.rule === undefined ? ruleOfSeries(s) : o.rule;
    if (r) out.sync = await startSeries(now.id, r, tz, o.userId);
    return out;
  }
  const tOld: any = tplOf(old, tz), tNew: any = tplOf(now, tz);
  const same = (k: string) => JSON.stringify(tOld[k] ?? null) === JSON.stringify(tNew[k] ?? null);
  const fields = FIELDS.filter((k) => !same(k));
  const timeChanged = TIME_KEYS.some((k) => !same(k));
  if (!fields.length && !timeChanged) return out;
  const tpl = { ...s.tpl };
  for (const k of fields) tpl[k] = tNew[k];
  if (timeChanged) for (const k of TIME_KEYS) tpl[k] = tNew[k];
  await db.setSeriesTpl(s.id, tpl);
  for (const x of await db.seriesEvents(s.id, o.scope === "all" ? null : date)) {
    if (x.id === now.id) continue;
    const patch: any = {};
    for (const k of ["title", "notes", "label", "remind", "location", "url", "reminders", "time_zone"]) if (fields.includes(k)) patch[k] = tNew[k];
    if (timeChanged) Object.assign(patch, { all_day: tNew.all_day }, timesFor(tNew, x.series_date, tz));
    if (Object.keys(patch).length) await db.updateEvent(x.id, patch, o.who);
    const extra: any = {};
    for (const k of ["label_id", "template_id", "brand", "soft", "sales_type", "person_id", "extra"]) if (fields.includes(k)) extra[k] = tNew[k];
    if (Object.keys(extra).length) await db.setEventExtra(x.id, extra);
    out.sync.push(x.id);
  }
  return out;
}

/** 删除重复活动：one = 只这一个；following = 这个和以后的；all = 全部（这一个由呼叫的人删）→ 要从 Google 删掉的对应 */
export async function deleteFromSeries(e: any, scope: "one" | "following" | "all", userId: number | null, tz: string) {
  const s: any = await db.getSeries(e.series_id);
  const gone: any[] = [], ids: number[] = [];
  if (!s) return { gone, ids };
  const date = e.series_date || localYmd(e.start, tz);
  if (scope === "one") { await db.addSeriesExdate(s.id, date); return { gone, ids }; }
  await db.setSeriesUntil(s.id, addDays(scope === "all" ? s.first_date : date, -1));
  for (const x of await db.seriesEvents(s.id, scope === "all" ? null : date)) {
    if (x.id === e.id) continue;
    gone.push(...((await db.listEventGoogle(x.id)) as any[]));
    if (await db.deleteEvent(x.id, userId)) ids.push(x.id);
  }
  return { gone, ids };
}

/** 排程：每组重复补上未来的活动 → 新活动 id */
export async function extendAll(tzFor: (calendarId: number | null) => Promise<string>, deadline = Date.now() + 20_000) {
  const made: number[] = [];
  for (const s of await db.seriesToExtend(`${Number(localYmd(new Date(), "UTC").slice(0, 4)) + 3}-12-31`)) {
    if (Date.now() > deadline) break;
    try { made.push(...(await extend(s.id, await tzFor(s.calendar_id)))); } catch (e) { console.error("[重复活动]", s.id, e); }
  }
  return made;
}
