// 浏览器测试用的本机伺服器（假资料）：网页在 :9300，API 在 :9301（不同网址 → 真的会检查 CORS）
const DBU = Deno.env.get("TEST_DB_URL") || ""; if (!["localhost", "127.0.0.1"].includes(new URL(DBU).hostname)) throw new Error("只能用本机的测试资料库");
for (const [k, v] of Object.entries({ API_BASE: "http://localhost:9301", APP_URL: "http://localhost:9300/app", ADMIN_EMAILS: "", LOCAL_PHOTO_DIR: await Deno.makeTempDir() })) Deno.env.set(k, v);
const { handle } = await import("../../supabase/functions/api/index.ts");
const ROOT = new URL("../../docs/", import.meta.url).pathname, OLD = Deno.env.get("OLD_DOCS") || "";
const MT: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml" };
let fail = { n: 0, status: 500, re: /./ }, delay = 0; const log: any[] = [];
const cors = { "access-control-allow-origin": "*" };
Deno.serve({ port: 9301, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  if (req.method === "OPTIONS") return handle(req);
  if (!["GET", "HEAD"].includes(req.method)) {
    const h = req.headers; log.push({ m: req.method, p: u.pathname + u.search, client: h.get("x-client"), user: h.get("x-op-user"), cal: h.get("x-cal"), strict: h.get("x-cal-strict"), key: h.get("x-op-key") });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (fail.n > 0 && fail.re.test(req.method + " " + u.pathname)) { fail.n--; return Response.json({ error: "temporary" }, { status: fail.status, headers: cors }); }
  }
  return handle(req);
});
Deno.serve({ port: 9300, onListen() {} }, async (req) => {
  const u = new URL(req.url), q = u.searchParams;
  if (u.pathname === "/__fail") { fail = { n: Number(q.get("n") || 0), status: Number(q.get("s") || 500), re: new RegExp(q.get("re") || ".") }; delay = Number(q.get("delay") || 0); return new Response("ok"); }
  if (u.pathname === "/__min") { q.get("v") ? Deno.env.set("MIN_CLIENT", q.get("v")!) : Deno.env.delete("MIN_CLIENT"); return new Response("ok"); }
  if (u.pathname === "/__log") return Response.json(log.splice(0));
  const m = /^\/(app|old)\/?(.*)$/.exec(u.pathname); if (!m || m[2].includes("..")) return new Response("", { status: 404 });
  const p = m[2] || "index.html";
  if (p === "js/config.js") return new Response('window.APP_CONFIG={apiBase:"http://localhost:9301"};', { headers: { "content-type": MT.js } });
  try {
    let b: any = await Deno.readFile((m[1] === "old" ? OLD : ROOT) + p);
    if (p.endsWith(".html")) b = new TextDecoder().decode(b).replace(/connect-src [^;"]*/, "connect-src 'self' http://localhost:9301"); // CSP 换成测试的 API 网址
    return new Response(b, { headers: { "content-type": MT[p.split(".").pop()!] || "application/octet-stream" } });
  } catch { return new Response("nf", { status: 404 }); }
});
