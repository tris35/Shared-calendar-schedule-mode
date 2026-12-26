// 一次性工具：把 Supabase Storage 里的照片（photos、photo-backup）复制到 Cloudflare R2，逐个核对。
// mode "copy"：复制 + 核对（大小和 SHA-256 一样才算成功），不删任何东西
// mode "check"：只核对，不改
// mode "cleanup"：核对通过的才从 Supabase 删除（R2 里没有或不一样的，绝对不删）
// 呼叫：POST，标头 x-cron-key（跟排程一样），内容 { mode }
import pg from "npm:pg@8.16.3";
import crypto from "node:crypto";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const pool = new pg.Pool({ connectionString: Deno.env.get("SUPABASE_DB_URL"), max: 2 });
const q = async (text: string, params: any[] = []) => (await pool.query(text, params)).rows;
const E = (k: string) => Deno.env.get(k) || "";
const SB = E("SUPABASE_URL"), KEY = E("SUPABASE_SERVICE_ROLE_KEY");
const sbHeaders: Record<string, string> = { apikey: KEY, ...(KEY.startsWith("eyJ") ? { Authorization: `Bearer ${KEY}` } : {}) };
const aws = new AwsClient({ accessKeyId: E("R2_ACCESS_KEY_ID"), secretAccessKey: E("R2_SECRET_ACCESS_KEY"), service: "s3", region: "auto" });
const BUCKET = E("R2_BUCKET"), BACKUP = E("R2_BACKUP_BUCKET") || `${BUCKET}-backup`;
const r2url = (b: string, key: string) => `https://${E("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${b}/${encodeURIComponent(key)}`;
const sbUrl = (b: string, key: string) => `${SB}/storage/v1/object/${b}/${encodeURIComponent(key)}`;
const sha = (d: ArrayBuffer) => crypto.createHash("sha256").update(new Uint8Array(d)).digest("hex");

async function one(from: string, to: string, key: string, mode: string) {
  const r: any = { bucket: from, key };
  const sr = await fetch(sbUrl(from, key), { headers: sbHeaders });
  if (!sr.ok) { r.error = `Supabase 读不到（${sr.status}）`; return r; }
  const data = await sr.arrayBuffer(); const mime = sr.headers.get("content-type") || "application/octet-stream";
  r.size = data.byteLength; const want = sha(data);
  const read = async () => { const g = await aws.fetch(r2url(to, key)); return g.ok ? sha(await g.arrayBuffer()) : null; };
  let got = await read();
  if (got !== want && mode === "copy") {
    const p = await aws.fetch(r2url(to, key), { method: "PUT", headers: { "Content-Type": mime }, body: data });
    if (!p.ok) { r.error = `R2 上传失败（${p.status} ${(await p.text()).slice(0, 120)}）`; return r; }
    r.copied = true; got = await read();
  }
  r.same = got === want;
  if (mode === "cleanup") {
    if (!r.same) { r.error = "R2 里没有或不一样，没有删"; return r; }
    const d = await fetch(sbUrl(from, key), { method: "DELETE", headers: sbHeaders });
    r.deleted = d.ok; if (!d.ok) r.error = `Supabase 删不掉（${d.status}）`;
  }
  return r;
}

Deno.serve(async (req) => {
  const kv = (await q("SELECT value FROM kv WHERE key = 'app'"))[0]?.value || {};
  const got = req.headers.get("x-cron-key") || "", want = String(kv.cronKey || "");
  if (!want || got.length !== want.length || !crypto.timingSafeEqual(new TextEncoder().encode(got), new TextEncoder().encode(want)))
    return new Response("forbidden", { status: 403 });
  if (!BUCKET || !E("R2_ACCESS_KEY_ID")) return Response.json({ ok: false, error: "还没设定 R2_*" }, { status: 500 });
  const { mode = "check" } = await req.json().catch(() => ({}));
  const rows = await q("SELECT bucket_id, name FROM storage.objects WHERE bucket_id IN ('photos','photo-backup') ORDER BY bucket_id, name");
  const results = [];
  for (const o of rows) results.push(await one(o.bucket_id, o.bucket_id === "photos" ? BUCKET : BACKUP, o.name, mode).catch((e) => ({ key: o.name, error: String(e?.message || e) })));
  const sum = { total: results.length, same: results.filter((x: any) => x.same).length, errors: results.filter((x: any) => x.error).length, deleted: results.filter((x: any) => x.deleted).length };
  return Response.json({ ok: true, mode, sum, results });
});
