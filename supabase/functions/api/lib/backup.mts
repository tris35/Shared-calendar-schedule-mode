// 备份：每个星期一早上自动寄给 Top Admin（Gmail 附件），管理员也可以在「设置」随时下载
//   events.csv   每个活动一行（用 Excel 打开）
//   backup.json  网站全部资料（可以用来复原）；不含密码、Google 授权、签名密钥；照片档案留在 Supabase，这里只有照片的资料
import { env } from "./env.mts";
import * as db from "./db.mts";
import { getSettings, saveSettings } from "./settings.mts";
import { calTemplates, calLabels, extraLines } from "./dashboard.mts";

const TABLES: [string, string][] = [
  ["calendars", "SELECT id, name, owner_id, label_names, event_templates, labels, timezone, created_at FROM calendars ORDER BY id"],
  ["users", "SELECT id, email, name, emoji, color, birth_month, birth_day, lang, timezone, onboarded, removed_at, created_at FROM users ORDER BY id"],
  ["calendar_members", "SELECT * FROM calendar_members ORDER BY calendar_id, user_id"],
  ["members", "SELECT * FROM members ORDER BY id"],
  ["events", "SELECT *, series_date::text AS series_date FROM events ORDER BY id"],
  // 日期转成文字，才不会因为时区差一天
  ["event_series", "SELECT id, calendar_id, freq, every, weekdays, monthly_by, monthdays, nth, first_date::text AS first_date, until_date::text AS until_date, exdates::text[] AS exdates, tpl, generated_to::text AS generated_to, created_by_id, created_at FROM event_series ORDER BY id"],
  ["event_files", "SELECT id, event_id, blob_key, name, mime, size, author, created_at FROM event_files ORDER BY id"],
  ["event_reactions", "SELECT * FROM event_reactions ORDER BY id"],
  ["comments", "SELECT * FROM comments ORDER BY id"],
  ["photos", "SELECT id, event_id, blob_key, mime, caption, author, size, created_at FROM photos ORDER BY id"],
  ["event_log", "SELECT * FROM event_log ORDER BY id"],
  ["activity", "SELECT * FROM activity ORDER BY id"],
  ["dash_rates", "SELECT * FROM dash_rates ORDER BY calendar_id, brand, cat, from_date"],
  ["dash_manual", "SELECT * FROM dash_manual ORDER BY id"],
  ["admin_requests", "SELECT * FROM admin_requests ORDER BY id"],
];

const csvCell = (v: any) => {
  let s = v == null ? "" : String(v);
  // 活动标题 / 备注是大家自己打的：= + - @ 开头的在 Excel 会被当成公式执行 → 前面加 ' 让它只是文字
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 一个日历的备份：只有这个日历的活动、成员、照片资料…… */
export async function buildBackup(calendarId: number) {
  const s = await getSettings();
  const data: Record<string, any[]> = {};
  for (const [name, query] of TABLES) data[name] = await db.rawQuery(query);
  const cid = Number(calendarId);
  const eq = (v: any) => Number(v) === cid;
  data.calendars = data.calendars.filter((c: any) => eq(c.id));
  const tz = data.calendars[0]?.timezone || s.timezone || "Asia/Kuala_Lumpur";
  data.calendar_members = data.calendar_members.filter((m: any) => eq(m.calendar_id));
  const uids = new Set(data.calendar_members.map((m: any) => m.user_id));
  data.users = data.users.filter((u: any) => uids.has(u.id));
  data.events = data.events.filter((e: any) => eq(e.calendar_id));
  const eids = new Set(data.events.map((e: any) => e.id));
  data.photos = data.photos.filter((p: any) => eids.has(p.event_id));
  const pids = new Set(data.photos.map((p: any) => p.id));
  data.comments = data.comments.filter((c: any) => eids.has(c.event_id) || pids.has(c.photo_id));
  data.event_log = data.event_log.filter((x: any) => eids.has(x.event_id));
  for (const k of ["event_series", "event_files", "event_reactions", "members", "activity", "dash_rates", "dash_manual", "admin_requests"]) data[k] = (data[k] || []).filter((x: any) => "calendar_id" in x ? eq(x.calendar_id) : "event_id" in x ? eids.has(x.event_id) : false);
  const settings = { timezone: tz };
  const now = new Date();
  const json = JSON.stringify({ app: "the-legend-calendar", version: 2, exported_at: now.toISOString(), timezone: tz, settings, tables: data }, null, 1);

  // Excel 用的活动清单
  const cals = new Map(data.calendars.map((c: any) => [c.id, c]));
  const users = new Map(data.users.map((u: any) => [u.id, u]));
  const d = (iso: any) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
  const tm = (iso: any) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const TICK: Record<string, string> = { non_all_soft: "Non-All Soft", all_soft: "All Soft", visit: "上门了解", vc: "VC了解" };
  const rows = [["日期 Date", "开始 Start", "结束 End", "全天 All day", "标题 Title", "模板 Template", "品牌 Brand", "勾选 Tick", "标签 Label", "负责人 Owner", "日历 Calendar", "备注 Notes", "栏位 Fields", "在回收站 In bin"]];
  for (const e of data.events) {
    const cal: any = cals.get(e.calendar_id);
    const tpl = calTemplates(cal).find((t: any) => t.id === e.template_id);
    const lab = calLabels(cal).find((l: any) => l.id === e.label_id);
    rows.push([d(e.start), e.all_day ? "" : tm(e.start), e.end && !e.all_day ? tm(e.end) : "", e.all_day ? "Y" : "", e.title, tpl?.name || "",
      e.brand || "", TICK[e.soft || e.sales_type] || "", lab?.name || "", (users.get(e.created_by_id) as any)?.name || e.created_by || "", cal?.name || "", e.notes || "", extraLines(tpl, e.extra).map(([k, v]) => `${k}: ${v}`).join("; "), e.deleted_at ? "Y" : ""]);
  }
  rows.sort((a, b) => (a === rows[0] ? -1 : b === rows[0] ? 1 : (a[0] + a[1]).localeCompare(b[0] + b[1])));
  const csv = "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"); // ﻿：Excel 才会正确显示中文
  const stamp = now.toLocaleDateString("en-CA", { timeZone: tz });
  return { json, csv, stamp, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) };
}

const KEEP = 4; // 留最近 4 份（大约 1 个月）
/** 每周备份：存在网站里（不寄信），每个日历只保留最近 4 份 */
export async function saveBackup() {
  const counts: any = {};
  for (const c of await db.listAllCalendars()) {
    const b = await buildBackup(c.id);
    await db.saveBackupRow(b.stamp, b.csv, b.json, b.counts, c.id);
    await db.trimBackups(KEEP, c.id);
    counts[c.id] = b.counts;
  }
  await saveSettings({ lastBackup: new Date().toISOString() } as any);
  return { ok: true, counts };
}
