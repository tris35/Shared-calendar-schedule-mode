// 定时工作：从 Google 读回变更、生日、重复活动、回收站、照片备份、每周备份
import * as db from "./lib/db.mts";
import { getSettings } from "./lib/settings.mts";
import { pullAll, mainUrl, syncEvent, syncQueue, deletePhotoData, auditGoogleCalendar } from "./lib/gcal.mts";
import { extendAll } from "./lib/repeat.mts";
import { calLabels } from "./lib/dashboard.mts";
import { saveBackup } from "./lib/backup.mts";
import { backupPhoto, dropPhotoBackup } from "./lib/photos.mts";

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

/** 照片备份：新照片复制一份；每星期备份时（weekly）把 App 里已经删掉的从备份区清掉 */
async function backupPhotos(weekly = false) {
  const end = Date.now() + 15_000;
  for (const key of await db.photosToBackup()) {
    if (Date.now() > end) break;
    try { await backupPhoto(key); await db.markPhotoBackedUp(key); } catch (e) { console.error(`[照片备份] ${key}`, e); }
  }
  if (weekly) for (const key of await db.expiredPhotoBackups()) { await dropPhotoBackup(key); await db.forgetPhotoBackup(key); }
}

/** 每 30 分钟：Google → App、生日、重复活动、回收站、照片备份 */
export async function googlePull() {
  await pullAll(mainUrl(""));
  await birthdays();
  await repeats();
  await purgeTrash();
  await backupPhotos().catch((e) => console.error("[照片备份]", e));
  return { ok: true };
}

/** 每星期：资料备份 + 照片备份整理 */
export async function weeklyBackup() {
  await backupPhotos(true).catch((e) => console.error("[照片备份]", e));
  return await saveBackup();
}

/** 只读检查（不改 Google） */
export const audit = (calendarId: number) => auditGoogleCalendar(1, calendarId);
