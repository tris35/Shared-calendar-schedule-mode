// 读取环境变量（Node.js / NestJS）
import process from "node:process";
export const env = (key: string): string | undefined => process.env[key] || undefined;

// 后端的公开网址，例如 https://calendar.example.com —— /api/... 都在它下面
export const apiBase = () =>
  (env("API_BASE") || (env("SUPABASE_URL") ? `${env("SUPABASE_URL")}/functions/v1` : "")).replace(/\/$/, "");
// 前端（GitHub Pages）的网址，例如 https://tris35.github.io/Shared-calendar
export const appUrl = () => (env("APP_URL") || "").replace(/\/$/, "");

// 背景工作：回应后继续执行（Node 服务器一直开着，所以不用等）。
// 还没做完的放在 pending 里，测试时可以等它们做完（/__test/flush）。
const pending = new Set<Promise<unknown>>();
export function later(p: Promise<unknown>) {
  const guarded: Promise<unknown> = p.catch((e) => console.error(e)).finally(() => pending.delete(guarded));
  pending.add(guarded);
}
/** 等所有背景工作做完（测试、关机前用） */
export async function settle() {
  while (pending.size) await Promise.all([...pending]);
}
