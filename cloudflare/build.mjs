// 把 supabase/functions/api 的后端复制到 .build/，换成 Cloudflare 的资料库（D1）和照片空间（R2）
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const SRC = path.join(here, "../supabase/functions/api");
const OUT = path.join(here, ".build/api");
const read = (f) => fs.readFileSync(f, "utf8");
function swap(text, from, to, file) {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`${file}: 找不到要替换的部分 ${from}`);
  return out;
}

fs.rmSync(path.join(here, ".build"), { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true, filter: (f) => !f.endsWith("deno.json") && !f.endsWith("deno.lock") });

// 设定：从 Worker 的环境变数读
for (const f of fs.readdirSync(OUT, { recursive: true })) {
  const file = path.join(OUT, f);
  if (!/\.m?ts$/.test(file)) continue;
  const t = read(file);
  if (t.includes("Deno.")) fs.writeFileSync(file, t.replaceAll("Deno.env.get(", "(globalThis as any).__ENV_GET("));
}

// 资料库：PostgreSQL 连线 → D1
const dbFile = path.join(OUT, "lib/db.mts");
let db = read(dbFile);
db = swap(db, /import pg from "pg";[\s\S]*?return r\.rows;\n\}\n/, 'import { d1Query as q } from "../../../src/d1.mts";\n', "db.mts");
for (const name of ["dashEvents", "ensureBirthdays"])
  db = swap(db, `export async function ${name}(`, `async function __pg_${name}(`, "db.mts");
db += "\n" + read(path.join(here, "src/db-overrides.mts"));
fs.writeFileSync(dbFile, db);

// 照片：Supabase Storage → R2
fs.writeFileSync(path.join(OUT, "lib/photos.mts"), 'export * from "../../../src/photos.mts";\n');

// 本地 Deno 启动的那一行不需要
const idx = path.join(OUT, "index.ts");
fs.writeFileSync(idx, swap(read(idx), /\nif \(import\.meta\.main\) Deno\.serve\(handle\);\n?/, "\n", "index.ts"));

const left = fs.readdirSync(OUT, { recursive: true }).filter((f) => /\.m?ts$/.test(f) && /\bDeno\./.test(read(path.join(OUT, f))));
if (left.length) throw new Error("还有 Deno 专用的程式：" + left.join(", "));
console.log("后端已准备好：.build/api");
