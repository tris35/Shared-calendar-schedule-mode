// 照片档案：线上存在 Supabase Storage 的私人 bucket「photos」；本地测试存在资料夹（LOCAL_PHOTO_DIR）
import fs from "node:fs/promises";
import { env } from "./env.mts";

const BUCKET = "photos";
function storage() {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  // 新式 secret key（sb_secret_…）只放 apikey；旧式 JWT key 也放 Authorization
  const headers: Record<string, string> = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) };
  return { base: `${url}/storage/v1/object/${BUCKET}`, headers };
}
const localPath = (key: string) => `${env("LOCAL_PHOTO_DIR")}/${key.replace(/[^\w.-]/g, "_")}`;

export async function putPhoto(key: string, data: ArrayBuffer, mime: string) {
  const s = storage();
  if (!s) { await fs.writeFile(localPath(key), new Uint8Array(data)); return; }
  const res = await fetch(`${s.base}/${encodeURIComponent(key)}`, { method: "POST", headers: { ...s.headers, "Content-Type": mime, "x-upsert": "true" }, body: data });
  if (!res.ok) throw new Error(`照片上传失败（${res.status} ${await res.text().catch(() => "")}）`);
}

export async function getPhotoData(key: string): Promise<ArrayBuffer | null> {
  const s = storage();
  if (!s) { try { const b = await fs.readFile(localPath(key)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; } catch { return null; } }
  const res = await fetch(`${s.base}/${encodeURIComponent(key)}`, { headers: s.headers });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`读取照片失败（${res.status}）`);
  return await res.arrayBuffer();
}

export async function deletePhotoData(key: string) {
  const s = storage();
  if (!s) { await fs.rm(localPath(key)).catch(() => {}); return; }
  await fetch(`${s.base}/${encodeURIComponent(key)}`, { method: "DELETE", headers: s.headers }).catch(() => {});
}

// ---------- 照片备份：复制到私人 bucket「photo-backup」（伺服器内复制，不用下载） ----------
const BACKUP = "photo-backup";
let bucketReady = false;
async function ensureBackupBucket(s: { headers: Record<string, string> }) {
  if (bucketReady) return;
  const res = await fetch(`${env("SUPABASE_URL")}/storage/v1/bucket`, { method: "POST", headers: { ...s.headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: BACKUP, name: BACKUP, public: false }) });
  if (!res.ok && res.status !== 409 && !/already exists|Duplicate/i.test(await res.text().catch(() => ""))) throw new Error(`无法建立备份区（${res.status}）`);
  bucketReady = true;
}
export async function backupPhoto(key: string) {
  const s = storage();
  if (!s) { // 本地测试：复制到 LOCAL_PHOTO_DIR/backup
    await fs.mkdir(`${env("LOCAL_PHOTO_DIR")}/backup`, { recursive: true });
    await fs.copyFile(localPath(key), `${env("LOCAL_PHOTO_DIR")}/backup/${key.replace(/[^\w.-]/g, "_")}`);
    return;
  }
  await ensureBackupBucket(s);
  const res = await fetch(`${env("SUPABASE_URL")}/storage/v1/object/copy`, { method: "POST", headers: { ...s.headers, "Content-Type": "application/json" },
    body: JSON.stringify({ bucketId: BUCKET, sourceKey: key, destinationBucket: BACKUP, destinationKey: key }) });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (!/already exists|Duplicate/i.test(t)) throw new Error(`照片备份失败（${res.status} ${t.slice(0, 120)}）`);
  }
}
export async function dropPhotoBackup(key: string) {
  const s = storage();
  if (!s) { await fs.rm(`${env("LOCAL_PHOTO_DIR")}/backup/${key.replace(/[^\w.-]/g, "_")}`).catch(() => {}); return; }
  await fetch(`${env("SUPABASE_URL")}/storage/v1/object/${BACKUP}/${encodeURIComponent(key)}`, { method: "DELETE", headers: s.headers }).catch(() => {});
}
