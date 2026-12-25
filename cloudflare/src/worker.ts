// 共享日历：Cloudflare Worker（网页 + 后端 + 定时工作）
//   /api/*         后端
//   /js/config.js  告诉网页：后端就在同一个网址
//   其他           网页文件（docs/）
import { AsyncLocalStorage } from "node:async_hooks";
import { vars } from "./globals.ts";
import { handle } from "../.build/api/index.ts";
import { getSettings } from "../.build/api/lib/settings.mts";

const requestCtx = new AsyncLocalStorage<{ waitUntil(p: Promise<unknown>): void }>();
// 回应之后还要做的工作（例如同步 Google）：交给 Cloudflare 继续执行
(globalThis as any).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => requestCtx.getStore()?.waitUntil(p) };

function setup(env: any, origin: string) {
  (globalThis as any).__CF = env;
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") vars[k] = v;
  vars.API_BASE ||= origin;
  vars.APP_URL ||= origin;
}

// 没有上传网页文件时：从 SITE_ORIGIN（例如 GitHub Pages）拿网页
async function siteFile(url: URL, req: Request, env: any) {
  const base = String(env.SITE_ORIGIN || "").replace(/\/$/, "");
  if (!base) return new Response("not found", { status: 404 });
  const res = await fetch(base + (url.pathname === "/" ? "/index.html" : url.pathname) + url.search, { method: req.method === "HEAD" ? "HEAD" : "GET", cf: { cacheTtl: 300 } } as any);
  const out = new Response(res.body, res);
  out.headers.delete("set-cookie");
  return out;
}

export default {
  async fetch(req: Request, env: any, ctx: ExecutionContext) {
    const url = new URL(req.url);
    setup(env, url.origin);
    if (url.pathname === "/js/config.js")
      return new Response("window.APP_CONFIG = { apiBase: location.origin };\n", { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return requestCtx.run(ctx, () => handle(req));
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return siteFile(url, req, env);
  },

  // 定时工作：每 30 分钟（Google 同步、生日、重复活动、回收站、照片备份）；每星期一早上 3 点（马来西亚时间）资料备份
  async scheduled(event: ScheduledController, env: any, ctx: ExecutionContext) {
    const origin = (env.APP_URL || "https://localhost").replace(/\/$/, "");
    setup(env, origin);
    const job = event.cron === "0 19 * * SUN" ? "backup" : "google-pull";
    await requestCtx.run(ctx, async () => {
      const { cronKey } = await getSettings();
      const res = await handle(new Request(`${origin}/api/cron/${job}`, { method: "POST", headers: { "x-cron-key": cronKey } }));
      if (!res.ok) console.error(`[定时 ${job}]`, res.status, await res.text());
    });
  },
};
