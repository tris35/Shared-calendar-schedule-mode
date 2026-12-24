// 汇入照片：把 Supabase Storage 的照片下载到 /data/photos（跟后端「照片存在文件夹」的命名一样）
import fs from "node:fs/promises";
// 用法（在 api 箱子里）：SRC_URL=https://xxx.supabase.co SRC_KEY=<secret key> node dist/scripts/migrate-photos.js
const url = (process.env["SRC_URL"] || "").replace(/\/$/, "");
const key = process.env["SRC_KEY"] || "";
const dir = process.env["LOCAL_PHOTO_DIR"] || "/data/photos";
if (!url || !key) { console.error("缺少 SRC_URL 或 SRC_KEY"); process.exit(1); }
const headers: Record<string, string> = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) };
const safe = (k: string) => k.replace(/[^\w.-]/g, "_");

async function list(bucket: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (res.status === 400 || res.status === 404) return out; // 没有这个 bucket
    if (!res.ok) throw new Error(`列出 ${bucket} 失败：${res.status} ${await res.text()}`);
    const items: any[] = await res.json();
    for (const it of items) {
      const full = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id == null) out.push(...await list(bucket, full)); // 文件夹
      else out.push(full);
    }
    if (items.length < 1000) return out;
  }
}

let done = 0, skipped = 0, failed = 0;
for (const [bucket, sub] of [["photos", ""], ["photo-backup", "/backup"]] as const) {
  const keys = await list(bucket);
  console.log(`[照片] ${bucket}：${keys.length} 个文件`);
  await fs.mkdir(dir + sub, { recursive: true });
  for (const k of keys) {
    const dest = `${dir}${sub}/${safe(k)}`;
    try { await fs.stat(dest); skipped++; continue; } catch { /* 还没下载 */ }
    const res = await fetch(`${url}/storage/v1/object/${bucket}/${k.split("/").map(encodeURIComponent).join("/")}`, { headers });
    if (!res.ok) { failed++; console.error(`  失败 ${k}：${res.status}`); continue; }
    await fs.writeFile(dest + ".part", new Uint8Array(await res.arrayBuffer()));
    await fs.rename(dest + ".part", dest);
    done++;
  }
}
console.log(`[照片] 下载 ${done}，已经有 ${skipped}，失败 ${failed}`);
if (failed) process.exit(1);
