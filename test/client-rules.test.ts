// 网页程式的规则（读程式检查）：只有 send() / sendPublic() 可以呼叫 API；不能用共用的 localStorage 决定身份；没有自动取消注册
// deno run -A test/client-rules.test.ts
const dir = new URL("../docs/js/", import.meta.url).pathname;
let fails = 0; const check = (n: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "✅" : "❌"} ${n}${ok ? "" : " got: " + JSON.stringify(got)}`); if (!ok) fails++; };
const src: Record<string, string> = {};
for (const d of ["", "dashboard/"]) for (const f of Deno.readDirSync(dir + d)) if (f.isFile && f.name.endsWith(".js")) src[d + f.name] = Deno.readTextFileSync(dir + d + f.name);
/** 那一行在哪个最外层（dashboard：第二层）的 function 里 */
const where = (f: string, re: RegExp) => { const out: string[] = []; let fn = "-"; for (const l of src[f].split("\n")) { const i = f.startsWith("dashboard/") ? "  " : "", m = new RegExp(`^${i}(?:async )?function (\\w+)`).exec(l) || (new RegExp(`^${i}(?:const|window|document|if)\\b`).test(l) ? [0, "-"] : null); if (m) fn = String(m[1]); if (!/^\s*\/\//.test(l) && re.test(l)) out.push(`${f}:${fn}`); } return out; };
const all = (re: RegExp) => Object.keys(src).flatMap((f) => where(f, re)).sort();
const same = (a: string[], b: string[]) => a.join() === b.sort().join();
let x = all(/\bfetch\(/);
check("fetch 只在 send、sendPublic（serverDown 只读网站自己的 manifest.json）", same(x, ["api.js:send", "api.js:sendPublic", "api.js:serverDown", "dashboard/dashboard.js:send"]), x);
x = all(/XMLHttpRequest|sendBeacon|EventSource\(|WebSocket\(/); check("没有其他送出方式（没有 sendBeacon 例外）", !x.length, x);
x = all(/ob-pending|obLive|auth\/cancel/); check("没有自动取消注册，也不碰旧的 ob-pending", !x.length, x);
x = all(/(store\.get|localStorage\.getItem)\(["']token["']\)/); check("只有这些地方可以读共用的钥匙（启动、比对是不是换人）", x.every((y) => /^(api\.js:(clearOwnToken|checkOwner|renewToken|-|freezeTab)|boot\.js:boot|dashboard\/dashboard\.js:(alive|-))$/.test(y)), x);
x = all(/(store\.get|localStorage\.getItem)\(["']cal["']\)/); check("只有单独打开的 Reports 启动时读共用的日历", same(x, ["dashboard/dashboard.js:-"]), x);
x = all(/store\.set\("token"/); check("写入钥匙：只有登录和 clearOwnToken", same(x, ["api.js:clearOwnToken", "auth.js:authSubmit"]), x);
x = all(/"tlw-offline"/); check("旧的离线资料库只在 oldAll() 打开，而且只读", same(x, ["api.js:oldAll"]) && /transaction\("q", "readonly"\)/.test(src["api.js"]), x);
const vers = [...["index.html", "dashboard.html", "sw.js"].map((f) => Deno.readTextFileSync(dir + "../" + f)), src["app-shell.js"]].flatMap((s) => [...s.matchAll(/(?:v=|the-legend-v)(\d{3,})/g)].map((m) => m[1]));
check("网页版本号全部一样", new Set(vers).size === 1, [...new Set(vers)]);
if (fails) { console.log(`❌ ${fails} 项没通过`); Deno.exit(1); } console.log("✅ 全部通过");
