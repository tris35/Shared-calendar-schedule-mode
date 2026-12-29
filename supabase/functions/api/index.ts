// 共享日历后端（Supabase Edge Function「api」）
// 网址：https://<项目>.supabase.co/functions/v1/api/...
//   /api/*                    App 的 API（网页呼叫）
//   /api/p/:id?s=签名          照片公开链接（Google 日历活动说明里用）
//   /api/av/:id?v=&s=签名      头像照片
//   /api/cal/<签名>.ics        订阅链接
//   /api/cron/google-pull     资料库排程：从 Google 日历读回变更
//   /api/cron/health          每 15 分钟：Supabase / Cloudflare / GitHub 状态页、空间 → 寄信
//   /api/health               App 的维修通知（不用登录）
import { sendDueReminders, sendTestPushes } from "./lib/push.mts";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import { handleApi } from "./routes/api.mts";
import { handleFeed } from "./routes/calendar-feed.mts";
import { handlePhotoLink } from "./routes/photo-link.mts";
import { handleAvatarLink } from "./routes/avatar-link.mts";
import { getSettings } from "./lib/settings.mts";
import { pullAll, mainUrl, syncEvent, syncQueue, deletePhotoData, auditGoogleCalendar, setCalendarEnabled, syncAll } from "./lib/gcal.mts";
import { extendAll } from "./lib/repeat.mts";
import * as db from "./lib/db.mts";
import { calLabels } from "./lib/dashboard.mts";
import { saveBackup } from "./lib/backup.mts";
import { backupPhoto, dropPhotoBackup } from "./lib/photos.mts";
import { checkHealth, healthDue, publicHealth } from "./lib/health.mts";
import { onceByKey } from "./lib/opkey.mts";
import { later } from "./lib/env.mts";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*", // 登录用 Authorization 标头（不用 cookie），所以可以开放
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, x-lang, x-cal, apikey, x-client-info, x-client, x-op-user, x-cal-strict, x-op-key",
  "Access-Control-Max-Age": "86400",
};

/** 每个人的生日：补上今年和明年的生日行程，并同步到 Google */
async function birthdays() {
  try {
    const tz = (await getSettings()).timezone || "Asia/Kuala_Lumpur";
    const cals = await db.listAllCalendars();
    const label = (cid: number) => {
      const l = calLabels(cals.find((c: any) => c.id === cid)).find((x: any) => /生日|birthday/i.test(x.name));
      return l ? { id: l.id, color: l.color } : null;
    };
    for (const id of await db.ensureBirthdays(tz, label)) await syncEvent(id, mainUrl(""));
  } catch (e) { console.error("[生日]", e); }
}

/** 重复活动：补上还没有的活动（每天 90 天；其他到 3 年后的年底），同步到 Google */
async function repeats() {
  try {
    const def = (await getSettings()).timezone || "Asia/Kuala_Lumpur";
    const ids = await extendAll(async (cid) => (await db.calendarTz(cid)) || def);
    if (ids.length) await syncQueue(ids, mainUrl(""), Date.now() + 60_000);
  } catch (e) { console.error("[重复活动]", e); }
}

/** 回收站超过 5 天的活动：真的删掉（连照片档案） */
async function purgeTrash() {
  try { for (const k of await db.purgeTrash()) await deletePhotoData(k); } catch (e) { console.error("[回收站]", e); }
  try { await db.dropUnfinishedSignups(); } catch (e) { console.error("[没完成的注册]", e); }
}

async function cronAllowed(req: Request) {
  const got = req.headers.get("x-cron-key") || "";
  const { cronKey } = await getSettings();
  return got.length === cronKey.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(cronKey));
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  // 只看 /api 之后的路径（不论前面有没有 /functions/v1）
  const i = url.pathname.indexOf("/api");
  const path = i >= 0 ? url.pathname.slice(i) : url.pathname;
  if (path !== url.pathname) { url.pathname = path; req = new Request(url, req); }

  let res: Response;
  try {
    const seg = path.split("/").filter(Boolean); // ["api", ...]
    if (seg[1] === "p" && seg[2]) res = await handlePhotoLink(req, seg[2]);
    else if (seg[1] === "av" && seg[2]) res = await handleAvatarLink(req, seg[2]);
    else if (seg[1] === "cal" && seg[2]) res = await handleFeed(req, seg[2]);
    else if (seg[1] === "cron" && req.method === "POST") {
      if (!(await cronAllowed(req))) res = new Response("forbidden", { status: 403 });
      else if (seg[2] === "google-pull") { await pullAll(mainUrl("")); await birthdays(); await repeats(); await purgeTrash(); await backupPhotos().catch((e) => console.error("[照片备份]", e)); res = Response.json({ ok: true }); }
      else if (seg[2] === "backup") { await backupPhotos(true).catch((e) => console.error("[照片备份]", e)); res = Response.json(await saveBackup()); } // 每个星期一早上 3 点（马来西亚时间）
      else if (seg[2]?.startsWith("audit-")) res = Response.json(await auditGoogleCalendar(1, Number(seg[2].slice(6)))); // 只读检查（不改 Google）
      else if (seg[2] === "warm") res = Response.json({ ok: true }); // 每分钟叫醒一次，保存时不用等伺服器启动
      else if (seg[2] === "health") { await db.cleanOpKeys().catch((e) => console.error("[op-key]", e)); res = Response.json((await healthDue()) ? await checkHealth() : { skipped: true }); } // 每 15 分钟检查一次
      else if (seg[2] === "test-push") res = Response.json(await sendTestPushes(mainUrl(""), Number(seg[3]) || 3, Math.min(20, Math.max(0, Number(seg[4]) || 1.5)) * 1000)); // 维护用：/cron/test-push/个数/间隔秒数
      else if (seg[2] === "reminders") { // 每分钟：到时间的提醒送到手机；下一分钟的也准备好、等到那一秒才发 → 在背景做，排程马上回覆
        later(sendDueReminders(mainUrl("")).then((r) => { if (r.due) console.log("[提醒]", JSON.stringify(r)); }));
        res = Response.json({ ok: true });
      }
      // 维护用（要 cron key）：和「设置」里取消勾选一样（只拿掉对应，App 活动保留，那个 Google 日历不动）
      else if (seg[2] === "google-untick") { const b: any = await req.json(); const r = await setCalendarEnabled(Number(b.userId), String(b.calendarId), false); res = Response.json({ ok: true, unlinked: r.unlinked.length }); }
      // 维护用（要 cron key）：和 /api/google/sync-all 一样；done: false → 再呼叫一次
      else if (seg[2] === "google-sync-all") { const b: any = await req.json(); res = Response.json(await syncAll(Number(b.userId), mainUrl(""))); }
      else res = new Response("not found", { status: 404 });
    } else if (seg[1] === "health" && req.method === "GET") res = Response.json(await publicHealth(req), { headers: { "Cache-Control": "public, max-age=60", Vary: "x-client" } }); // 给 App 的维修通知（不用登录）
    else if (seg[0] === "api") res = await onceByKey(req, url, () => handleApi(req)); // 同一个编号的修改只做一次
    else res = Response.json({ ok: true, app: "shared-calendar" }); // 健康检查
  } catch (err) {
    console.error(err);
    res = Response.json({ error: String((err as any)?.message || err) }, { status: 500 });
  }
  const out = new Response(res.body, res); // 复制一份，标头才能修改
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

if (import.meta.main) Deno.serve(handle);

/** 照片备份：新照片复制到「photo-backup」；每星期备份时（weekly）把 App 里已经删掉的从备份区清掉 */
async function backupPhotos(weekly = false) {
  const end = Date.now() + 15_000;
  for (const key of await db.photosToBackup()) {
    if (Date.now() > end) break;
    try { await backupPhoto(key); await db.markPhotoBackedUp(key); } catch (e) { console.error(`[照片备份] ${key}`, e); }
  }
  if (weekly) for (const key of await db.expiredPhotoBackups()) { await dropPhotoBackup(key); await db.forgetPhotoBackup(key); }
}
