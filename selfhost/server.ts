// 自己的服务器：用 Deno 执行同一份后端程式（supabase/functions/api），再加上定时工作
// Supabase 上的定时工作是 pg_cron 呼叫 /api/cron/*；这里改成程式自己定时呼叫
import { handle } from "../supabase/functions/api/index.ts";
import { getSettings } from "../supabase/functions/api/lib/settings.mts";

// 背景工作（Google 同步等）：回应后继续执行，不用另外等
(globalThis as any).EdgeRuntime = { waitUntil: (_p: Promise<unknown>) => {} };

const port = Number(Deno.env.get("PORT") || 8000);
Deno.serve({ port, hostname: "0.0.0.0" }, handle);

const running = new Set<string>();
async function runJob(job: string) {
  if (running.has(job)) return; // 上一次还没做完就跳过
  running.add(job);
  const started = Date.now();
  try {
    const { cronKey } = await getSettings();
    const res = await handle(new Request(`http://localhost/api/cron/${job}`, { method: "POST", headers: { "x-cron-key": cronKey } }));
    console.log(`[排程] ${job} ${res.status} ${Date.now() - started}ms`);
  } catch (e) {
    console.error(`[排程] ${job} 失败`, e);
  } finally {
    running.delete(job);
  }
}

// 每分钟检查一次（UTC 时间）
// google-pull：每 30 分钟（跟 Supabase 一样）；backup：每星期日 19:00 UTC = 马来西亚星期一早上 3 点
setInterval(() => {
  const d = new Date();
  const m = d.getUTCMinutes(), h = d.getUTCHours();
  if (m % 30 === 0) runJob("google-pull");
  if (d.getUTCDay() === 0 && h === 19 && m === 0) runJob("backup");
}, 60_000);
setTimeout(() => runJob("google-pull"), 20_000); // 启动后先同步一次

console.log(`[服务器] 后端已启动，port ${port}`);
