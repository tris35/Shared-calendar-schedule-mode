// 用原本的测试档测试 NestJS 后端：
//   把 test/*.test.ts 复制到 server/.test/，把 handle() 换成打到 NestJS 后端（server/dist），然后用 Deno 执行。
// 需要：Deno、PostgreSQL（TEST_DB_URL）、先执行 npm run build。
// 用法（在 server/ 里）：TEST_DB_URL=postgres://... npm test        只跑某几个：npm test -- repeat v2
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const server = path.join(here, "..", "server");
const out = path.join(server, ".test");
fs.mkdirSync(out, { recursive: true });

fs.writeFileSync(path.join(out, "shim.ts"), `// 自动产生：让测试里的 handle(Request) 打到 NestJS 后端
// @ts-ignore 编译好的 JS
const { startTestServer, settle } = await import("../dist/testing.js");
const { base } = await startTestServer();
(globalThis as any).__pending = { splice: () => [settle()] }; // 测试里的 flush() = 等背景工作做完
export async function handle(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const i = u.pathname.indexOf("/api");
  const p = i >= 0 ? u.pathname.slice(i) : u.pathname;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
  return await fetch(base + p + u.search, { method: req.method, headers: req.headers, body, redirect: "manual" });
}
`);

const only = process.argv.slice(2);
const files = fs.readdirSync(here).filter((f) => f.endsWith(".test.ts") && (!only.length || only.some((o) => f.startsWith(o))));
const deno = process.env.DENO || "deno";
let failed = 0;
for (const f of files) {
  const src = fs.readFileSync(path.join(here, f), "utf8")
    .replace(/\.\.\/supabase\/functions\/api\/index\.ts/g, "./shim.ts")
    .replace(/\.\.\/supabase\/functions\/api\/lib\/([a-z-]+)\.mts/g, "../dist/lib/$1.mjs");
  fs.writeFileSync(path.join(out, f), src);
  console.log(`\n===== ${f} =====`);
  const r = spawnSync(deno, ["run", "-A", "--config", "deno.json", `.test/${f}`], { cwd: server, stdio: "inherit", env: process.env });
  if (r.status !== 0) { failed++; console.log(`❌ ${f} 失败（exit ${r.status}）`); }
}
console.log(failed ? `\n${failed} 个测试档失败` : "\n全部测试档通过");
process.exit(failed ? 1 : 0);
