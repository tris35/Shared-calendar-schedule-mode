// 设置：存在资料库的 kv 表（只有服务器端读得到，不会出现在网页里）
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import { DEFAULT_TZ } from "./time.mts";
import { getKv, setKv } from "./db.mts";
import { apiBase } from "./env.mts";

export type Settings = {
  timezone: string;
  secret: string;              // 用来签名（照片链接、订阅链接、Google 登录）
  cronKey: string;             // 资料库排程（pg_cron）呼叫 /api/cron/* 时用的密钥
  cronUrl?: string;            // 排程要呼叫的网址（这个函数自己的网址，自动记下）
  labelNames?: Record<string, string>; // 颜色标签的自订名称（例如 番茄红 = 拍摄），所有人共用
  waIntro?: string;            // 给客户的讯息：自己写的开头（可用 {title} {date} {time}）
  waOutro?: string;            // 给客户的讯息：自己写的结尾
  waDefault?: string;          // 新行程「给客户的讯息」默认内容
  adminEmails?: string[];      // 在 App「设置」加的管理员（另外还有 Supabase 密钥 ADMIN_EMAILS）
  topAdmins?: string[];
  lastBackup?: string;         // 上次寄出每周备份的时间        // Top Admin（可以批准管理员申请、收到弹出通知）；没设定 = 第一批管理员
};



/** 在 App 里加的管理员（小写），getSettings / saveSettings 时更新 */
export let extraAdmins: string[] = [];
/** Top Admin 的 Gmail（小写）；null = 还没设定过（用第一批管理员） */
export let topAdmins: string[] | null = null;

let cache: { at: number; value: Settings } | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const s = ((await getKv("app")) as Partial<Settings> | null) ?? {};
  let changed = false;
  if (!s.secret) { s.secret = crypto.randomBytes(32).toString("hex"); changed = true; }
  if (!s.cronKey) { s.cronKey = crypto.randomBytes(24).toString("hex"); changed = true; }
  if (!s.timezone) { s.timezone = DEFAULT_TZ; changed = true; }
  const base = apiBase();
  if (base && s.cronUrl !== base) { s.cronUrl = base; changed = true; }
  if (changed) await setKv("app", s);
  cache = { at: Date.now(), value: s as Settings };
  extraAdmins = (s.adminEmails || []).map((x) => x.toLowerCase());
  topAdmins = s.topAdmins ? s.topAdmins.map((x) => x.toLowerCase()) : null;
  return s as Settings;
}

export async function saveSettings(patch: Partial<Settings>) {
  const s = { ...(await getSettings()), ...patch };
  await setKv("app", s);
  cache = { at: Date.now(), value: s };
  extraAdmins = (s.adminEmails || []).map((x) => x.toLowerCase());
  topAdmins = s.topAdmins ? s.topAdmins.map((x) => x.toLowerCase()) : null;
  return s;
}

export async function sign(text: string) {
  const { secret } = await getSettings();
  return crypto.createHmac("sha256", secret).update(text).digest("hex").slice(0, 32);
}
export async function verify(text: string, sig: string) {
  const good = await sign(text);
  return typeof sig === "string" && sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
export const photoSignature = (photoId: number) => sign(`photo:${photoId}`);
export const avatarSignature = (userId: number) => sign(`avatar:${userId}`);
export const verifyAvatarSignature = (userId: number, sig: string) => verify(`avatar:${userId}`, sig);
export const verifyPhotoSignature = (photoId: number, sig: string) => verify(`photo:${photoId}`, sig);
