// 最低网页版本：旧网页不会分开每个帐号的离线修改，所以不能再写资料（只能看）
// 环境变量 MIN_CLIENT=2 才开始拒绝；先上后端、再上网页，最后才打开

export const minClient = () => Number(Deno.env.get("MIN_CLIENT") || 0) || 0;

/** 可以不带 x-client: 2 的写入：只有这 8 个（method 和路径要完全一样）。新增的 API 预设都要带 */
export const NO_CLIENT_OK = new Set([
  "POST auth/signup", "POST auth/login", "POST auth/forgot", "POST auth/reset", "POST auth/cancel", "POST auth/logout",
  "POST google/push", // Google 伺服器送来的，不是网页
  "POST push/ack", // 手机的背景程式回报收到通知，不是网页
]);
const isRead = (method: string) => method === "GET" || method === "HEAD" || method === "OPTIONS";

/** 旧网页的写入 → 要拒绝。只能回 503：旧网页收到 4xx 会把离线修改删掉 */
export const oldClientWrite = (method: string, seg: string[], client: string | null) =>
  minClient() >= 2 && !isRead(method) && client !== "2" && !NO_CLIENT_OK.has(`${method} ${seg.join("/")}`);

/** 资料库连不上（不是资料有问题）→ 503，网页会留着再试 */
export function isDbDown(err: any): boolean {
  const code = String(err?.code || "");
  return /^(08|53|57P0)/.test(code) || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN"].includes(code)
    || /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/i.test(String(err?.message || ""))
    || (Array.isArray(err?.errors) && err.errors.some(isDbDown)); // AggregateError
}
