// 要比后端程式先载入：后端一启动就会读设定
export const vars: Record<string, string> = {};
// 后端读设定（环境变数）
(globalThis as any).__ENV_GET = (key: string) => vars[key] || undefined;

// Google 锁：没有设定 GOOGLE_SYNC=on 时，完全不连 Google（不读、不写、不登入），避免 Google 日历出现重复的活动
const GOOGLE_HOSTS = /(^|\.)(googleapis\.com|google\.com|googleusercontent\.com)$/i;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: any, init?: any) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (GOOGLE_HOSTS.test(url.hostname) && vars.GOOGLE_SYNC !== "on") throw new Error("测试版不连接 Google 日历");
  return realFetch(input, init);
}) as typeof fetch;
