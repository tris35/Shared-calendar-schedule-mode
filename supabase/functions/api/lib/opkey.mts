// 防止重复新增：同一个帐号、同一个编号（x-op-key）的修改只做一次。
// 例：网络很差，伺服器已经存好，但回覆没传回手机 → 手机用同一个编号再送 → 直接回覆上次的结果，不会多一个活动
import * as db from "./db.mts";
import { currentUser } from "./auth.mts";

const KEY_RE = /^[\w:.-]{8,100}$/;

export async function onceByKey(req: Request, url: URL, run: () => Promise<Response>): Promise<Response> {
  const key = req.headers.get("x-op-key") || "";
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !KEY_RE.test(key)) return run();
  const me: any = await currentUser(req, url).catch(() => null);
  if (!me) return run(); // 没登录 → 照常处理（会回 401）
  const c = await db.claimOpKey(me.id, key);
  if (c.busy) return Response.json({ error: "上一次还在处理，请稍后", code: "op_busy" }, { status: 503, headers: { "Retry-After": "5" } });
  if (!c.fresh) return new Response(c.body || "{}", { status: c.status, headers: { "content-type": "application/json", "x-op-replay": "1" } });
  let res: Response;
  try { res = await run(); } catch (e) { await db.dropOpKey(me.id, key).catch(() => {}); throw e; }
  // 只记住成功的；失败的（没做到）可以再送一次
  if (!res.ok) { await db.dropOpKey(me.id, key).catch(() => {}); return res; }
  const body = await res.clone().text().catch(() => "");
  await db.finishOpKey(me.id, key, res.status, body.length > 1_000_000 ? "{}" : body).catch((e) => console.error("[op-key]", e));
  return res;
}
