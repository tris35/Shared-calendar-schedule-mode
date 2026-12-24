// 定时工作：由后端自己定时执行（也可以用 POST /api/cron/:job 手动执行，要带 x-cron-key）
//   google-pull：每 30 分钟；backup：每星期日 19:00 UTC = 马来西亚星期一早上 3 点
import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { googlePull, weeklyBackup } from "./jobs.ts";

@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timers: NodeJS.Timeout[] = [];
  private running = new Set<string>();

  onApplicationBootstrap() {
    if (process.env.TEST_MODE === "1" || process.env.SCHEDULE === "0") return; // 测试时不跑
    this.timers.push(setInterval(() => {
      const d = new Date();
      const m = d.getUTCMinutes(), h = d.getUTCHours();
      if (m % 30 === 0) this.run("google-pull", googlePull);
      if (d.getUTCDay() === 0 && h === 19 && m === 0) this.run("backup", weeklyBackup);
    }, 60_000));
    this.timers.push(setTimeout(() => this.run("google-pull", googlePull), 20_000)); // 启动后先同步一次
  }

  onApplicationShutdown() { for (const t of this.timers) clearTimeout(t); }

  private async run(job: string, fn: () => Promise<unknown>) {
    if (this.running.has(job)) return; // 上一次还没做完就跳过
    this.running.add(job);
    const started = Date.now();
    try { await fn(); console.log(`[排程] ${job} ${Date.now() - started}ms`); }
    catch (e) { console.error(`[排程] ${job} 失败`, e); }
    finally { this.running.delete(job); }
  }
}
