// 要撤销的 Google 授权（PR3）：每个 token 一笔，先加密存好，再由 worker 撤销。
// 不在交易里连 Google；做完（或确定不用做）才标 done；领取有租约，worker 中途死掉 → 租约过期后别人接手。
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import * as db from "./db.mts";
import { getSettings } from "./settings.mts";
import { env } from "./env.mts";

const REVOKE_URL = () => env("GOOGLE_REVOKE_URL") || "https://oauth2.googleapis.com/revoke";
const MAX_TRIES = 8;

async function keys() {
  const { secret } = await getSettings();
  return {
    enc: crypto.createHmac("sha256", secret).update("revoke-outbox:enc").digest(),
    fp: (t: string) => crypto.createHmac("sha256", secret).update("revoke-outbox:fp:" + t).digest("hex"),
  };
}
export async function tokenFingerprint(token: string) { return (await keys()).fp(token); }
async function encrypt(token: string) {
  const k = await keys(), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", k.enc, iv);
  const ct = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join(".");
}
async function decrypt(s: string) {
  const k = await keys(), [iv, tag, ct] = s.split(".").map((x) => Buffer.from(x, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", k.enc, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
/** 排进撤销（可以在交易里呼叫：只写资料库）。同一个 token 只会有一笔 */
export async function enqueueRevoke(token: string, gmail: string, source: string, attemptId: number | null = null, delayMin = 20) {
  if (!token) return false;
  const k = await keys();
  return db.insertRevoke({ fp: k.fp(token), enc: await encrypt(token), gmail, source, attemptId, delayMin });
}

/** 处理到期的撤销（cron 每分钟）。回 { done, retry, lost } */
export async function processRevokes(opts: { limit?: number; owner?: string; leaseSec?: number; beforeCall?: (id: number) => Promise<void> } = {}) {
  db.assertNoTx("撤销 Google 授权");
  const owner = opts.owner || crypto.randomUUID();
  const rows = await db.claimRevokes(owner, opts.limit ?? 5, opts.leaseSec ?? 120);
  const out = { done: 0, retry: 0, lost: 0 };
  for (const r of rows) {
    const id = Number(r.id), tries = Number(r.attempts);
    const finish = async (done: boolean, result: string, retryMin = 0) => {
      if (await db.finishRevoke(id, owner, done, result, retryMin)) done ? out.done++ : out.retry++;
      else { out.lost++; console.error(`[撤销] id=${id} 租约已经被别人接手，结果没写：${result}`); }
    };
    try {
      if (!r.token_enc) { await finish(true, "invalid_token"); continue; }
      // 同一个 Gmail 还有连结 → 不能撤销（Google 会把那个连结一起撤销）；有还没完成的连接 → 15 分钟后再看
      const use = await db.gmailInUse(String(r.gmail_lc));
      if (use.link) { await finish(true, "in_use"); continue; }
      if (use.pending) { await finish(false, "pending_connect", 15); continue; }
      const token = await decrypt(String(r.token_enc));
      if (opts.beforeCall) await opts.beforeCall(id);
      const res = await fetch(REVOKE_URL(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) });
      const data: any = await res.json().catch(() => ({}));
      if (res.ok) await finish(true, "ok");
      else if (res.status === 400 && /invalid_token|invalid_grant/.test(String(data.error || ""))) await finish(true, "invalid_token"); // 已经失效 = 做完
      else if (tries >= MAX_TRIES) await finish(true, "gave_up");
      else await finish(false, `http_${res.status}`, Math.min(360, 2 ** tries));
    } catch (e) {
      console.error(`[撤销] id=${id}`, (e as any)?.message || e);
      if (tries >= MAX_TRIES) await finish(true, "gave_up"); else await finish(false, "error", Math.min(360, 2 ** tries));
    }
  }
  return out;
}
