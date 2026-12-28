// 寄信：用 App 的 Gmail（Google「应用程式密码」；Supabase 不能用 587 端口，所以用 465 SSL）
import { env } from "./env.mts";
import * as db from "./db.mts";

/** 系统警告（空间快满、服务出问题）都寄给这个人 */
export const ALERT_EMAIL = "szeyinkeow@gmail.com";

/** 测试用（MAIL_TEST=1）：信不寄出去，放在这里给测试检查 */
export const testOutbox: { to: string[]; subject: string; text: string; attachments?: any[] }[] = [];
const testMode = () => env("MAIL_TEST") === "1";
export function mailReady() {
  if (testMode()) return true;
  return !!((env("GMAIL_USER") || "").trim() && (env("GMAIL_APP_PASSWORD") || "").trim());
}
export async function sendMail(to: string | string[], subject: string, text: string, html?: string, attachments?: { filename: string; content: Uint8Array; contentType: string }[]) {
  db.assertNoTx("寄信");
  if (testMode()) { testOutbox.push({ to: Array.isArray(to) ? to : [to], subject, text, attachments }); return; }
  const gUser = (env("GMAIL_USER") || "").trim(), gPass = (env("GMAIL_APP_PASSWORD") || "").replace(/\s+/g, "");
  if (!gUser || !gPass) throw new Error("mail not configured");
  const nodemailer = (await import("nodemailer")).default;
  const tr = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: gUser, pass: gPass } });
  await tr.sendMail({ from: `"Shared Calendar" <${gUser}>`, to: Array.isArray(to) ? to.join(", ") : to, subject, text, html, attachments });
}

/** 同一个警告在 hours 小时内只寄一次（记在 kv） */
export async function alertOnce(key: string, hours: number, to: string[], subject: string, text: string) {
  const sent = ((await db.getKv("alerts_sent")) as Record<string, number> | null) || {};
  if (sent[key] && Date.now() - sent[key] < hours * 3600_000) return false;
  if (!mailReady()) return false;
  try { await sendMail([...new Set(to.map((x) => x.toLowerCase()))], subject, text); }
  catch (e) { console.error("alert mail", String((e as any)?.message || e).slice(0, 200)); return false; }
  sent[key] = Date.now();
  await db.setKv("alerts_sent", sent);
  return true;
}
