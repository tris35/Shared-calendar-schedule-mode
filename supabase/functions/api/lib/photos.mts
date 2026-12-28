// 照片档案：有设定 R2_* 时存在 Cloudflare R2（10 GB 免费）；否则存在 Supabase Storage 的私人 bucket「photos」；本地测试存在资料夹（LOCAL_PHOTO_DIR）
// 搬家期间：R2 里找不到的旧照片，会再去 Supabase 找
import { AwsClient } from "aws4fetch";
import { env } from "./env.mts";
import { assertNoTx } from "./db.mts";

// ---------- Cloudflare R2（S3 介面） ----------
let r2c: AwsClient | null = null;
function r2() {
  const acct = env("R2_ACCOUNT_ID"), id = env("R2_ACCESS_KEY_ID"), secret = env("R2_SECRET_ACCESS_KEY"), bucket = env("R2_BUCKET");
  if (!acct || !id || !secret || !bucket) return null;
  r2c ||= new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
  const host = `https://${acct}.r2.cloudflarestorage.com`;
  return { aws: r2c, host, url: (b: string, key: string) => `${host}/${b}/${encodeURIComponent(key)}`, bucket, backup: env("R2_BACKUP_BUCKET") || `${bucket}-backup` };
}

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
  assertNoTx("照片空间");
  const r = r2();
  if (r) {
    const res = await r.aws.fetch(r.url(r.bucket, key), { method: "PUT", headers: { "Content-Type": mime }, body: data });
    if (!res.ok) throw new Error(`照片上传失败（R2 ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}）`);
    return;
  }
  const s = storage();
  if (!s) { await Deno.writeFile(localPath(key), new Uint8Array(data)); return; }
  const res = await fetch(`${s.base}/${encodeURIComponent(key)}`, { method: "POST", headers: { ...s.headers, "Content-Type": mime, "x-upsert": "true" }, body: data });
  if (!res.ok) throw new Error(`照片上传失败（${res.status} ${await res.text().catch(() => "")}）`);
}

/** R2 的限时直接网址（浏览器直接从 R2 下载，不经过 Supabase、不占 Supabase 流量）；没设定 R2 → null */
export async function photoDirectUrl(key: string, seconds = 3600): Promise<string | null> {
  const r = r2();
  if (!r) return null;
  const u = new URL(r.url(r.bucket, key));
  u.searchParams.set("X-Amz-Expires", String(seconds));
  return (await r.aws.sign(new Request(u, { method: "GET" }), { aws: { signQuery: true } })).url;
}

export async function getPhotoData(key: string): Promise<ArrayBuffer | null> {
  const r = r2();
  if (r) {
    const res = await r.aws.fetch(r.url(r.bucket, key));
    if (res.ok) return await res.arrayBuffer();
    if (res.status !== 404) throw new Error(`读取照片失败（R2 ${res.status}）`);
    // R2 没有 → 可能是还没搬过来的旧照片，往下去 Supabase 找
  }
  const s = storage();
  if (!s) { try { return (await Deno.readFile(localPath(key))).buffer as ArrayBuffer; } catch { return null; } }
  const res = await fetch(`${s.base}/${encodeURIComponent(key)}`, { headers: s.headers });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`读取照片失败（${res.status}）`);
  return await res.arrayBuffer();
}

export async function deletePhotoData(key: string) {
  assertNoTx("照片空间");
  const r = r2();
  if (r) await r.aws.fetch(r.url(r.bucket, key), { method: "DELETE" }).catch(() => {});
  const s = storage();
  if (!s) { await Deno.remove(localPath(key)).catch(() => {}); return; }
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
  assertNoTx("照片空间");
  const r = r2();
  if (r) { // R2 里复制到备份 bucket（伺服器内复制，不用下载）
    const res = await r.aws.fetch(r.url(r.backup, key), { method: "PUT", headers: { "x-amz-copy-source": `/${r.bucket}/${encodeURIComponent(key)}` } });
    if (res.ok) return;
    if (res.status !== 404) throw new Error(`照片备份失败（R2 ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}）`);
    // 来源不在 R2（旧照片还在 Supabase）→ 往下用 Supabase 的备份
  }
  const s = storage();
  if (!s) { // 本地测试：复制到 LOCAL_PHOTO_DIR/backup
    await Deno.mkdir(`${env("LOCAL_PHOTO_DIR")}/backup`, { recursive: true });
    await Deno.copyFile(localPath(key), `${env("LOCAL_PHOTO_DIR")}/backup/${key.replace(/[^\w.-]/g, "_")}`);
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
  const r = r2();
  if (r) await r.aws.fetch(r.url(r.backup, key), { method: "DELETE" }).catch(() => {});
  const s = storage();
  if (!s) { await Deno.remove(`${env("LOCAL_PHOTO_DIR")}/backup/${key.replace(/[^\w.-]/g, "_")}`).catch(() => {}); return; }
  await fetch(`${env("SUPABASE_URL")}/storage/v1/object/${BACKUP}/${encodeURIComponent(key)}`, { method: "DELETE", headers: s.headers }).catch(() => {});
}
