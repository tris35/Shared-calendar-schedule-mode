// 资料库：Cloudflare D1（SQLite）。
// 后端的查询是 PostgreSQL 写法，这里在执行前换成 SQLite 写法，结果也整理成一样的格式。
import { Buffer } from "node:buffer";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const nowPlus = (sign: string, amount: string) => `strftime('%Y-%m-%dT%H:%M:%fZ','now',${amount.startsWith("'") ? `'${sign}' || ${amount}` : `'${sign}${amount}'`})`;

const cache = new Map<string, string>();
export function toSqlite(text: string) {
  const hit = cache.get(text);
  if (hit) return hit;
  let s = text
    .replace(/\$(\d+)/g, "?$1")
    .replace(/extract\(epoch FROM now\(\) - (\w+)\)/gi, "((julianday('now') - julianday($1)) * 86400)")
    .replace(/NOW\(\) - \((\?\d+) \|\| ' seconds'\)::interval/gi, (_m, p) => `strftime('%Y-%m-%dT%H:%M:%fZ','now','-' || ${p} || ' seconds')`)
    .replace(/NOW\(\) - make_interval\((\w+) => (\?\d+)\)/gi, (_m, unit, p) => `strftime('%Y-%m-%dT%H:%M:%fZ','now','-' || ${p} || ' ${unit}')`)
    .replace(/NOW\(\) ([+-]) INTERVAL '([^']+)'/gi, (_m, sign, amt) => nowPlus(sign, amt))
    .replace(/NOW\(\)/gi, NOW)
    .replace(/'epoch'/g, "'1970-01-01T00:00:00.000Z'")
    .replace(/IS NOT DISTINCT FROM/gi, "IS")
    .replace(/IS DISTINCT FROM/gi, "IS NOT")
    .replace(/\bILIKE\b/gi, "LIKE")
    .replace(/\bbtrim\(/gi, "trim(")
    .replace(/\bGREATEST\(/gi, "MAX(")
    .replace(/\bcardinality\(/gi, "json_array_length(")
    .replace(/\barray_append\((\w+), /gi, (_m, col) => `json_insert(${col}, '$[#]', `)
    .replace(/to_char\(([\w."]+), 'YYYY-MM-DD'\)/gi, "substr($1, 1, 10)")
    .replace(/::(int|bigint|text|jsonb|date|timestamptz|timestamp|interval)(\[\])?/gi, "")
    .replace(/= ANY\(([^()]+)\)/gi, "IN (SELECT value FROM json_each($1))");
  if (/AT TIME ZONE|make_timestamptz/i.test(s)) throw new Error("SQLite 不支援这个查询：" + s.slice(0, 120));
  cache.set(text, s);
  return s;
}

// 有时区的时间 → 统一成 2026-12-25T10:00:00.000Z（和资料库里存的格式一样，才能比较大小）
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
function param(v: any) {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
  if (Array.isArray(v) || (typeof v === "object" && !(v instanceof ArrayBuffer))) return JSON.stringify(v);
  if (typeof v === "string" && DATETIME.test(v)) { const d = new Date(v); if (!Number.isNaN(d.getTime())) return d.toISOString(); }
  if (typeof v === "bigint") return Number(v);
  return v;
}

// 存成 JSON 文字的栏位 → 读出来变回物件 / 清单
const JSON_COLS = new Set(["label_names", "event_templates", "labels", "extra", "reminders", "counts", "tpl", "nth", "tours_seen", "event_ids", "weekdays", "monthdays", "exdates", "value"]);
// 是/否栏位 → true / false
const BOOL_COLS = new Set(["revoked", "is_admin", "all_day", "remind", "customer_auto", "customer_hidden", "dash_excluded", "enabled", "pull_again", "wa_allowed", "onboarded",
  "admin", "deleted", "excluded", "ev_exists", "ev_deleted", "ev_all_day"]);
// 金额栏位：和 PostgreSQL 一样读成文字
const NUMERIC_COLS = new Set(["amount_total", "amount_paid", "list", "custom"]);

function row(r: any) {
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (v == null) continue;
    if (JSON_COLS.has(k) && typeof v === "string") { try { r[k] = JSON.parse(v); } catch { /* 不是 JSON：保留文字 */ } }
    else if (BOOL_COLS.has(k) && typeof v === "number") r[k] = v !== 0;
    else if (NUMERIC_COLS.has(k) && typeof v === "number") r[k] = String(v);
    else if (k === "data" && Array.isArray(v)) r[k] = Buffer.from(v);
  }
  return r;
}

export async function d1Query(text: string, params: any[] = []): Promise<any[]> {
  const db = (globalThis as any).__CF?.DB;
  if (!db) throw new Error("没有设定资料库（D1 binding DB）");
  const stmt = db.prepare(toSqlite(text));
  const { results } = await (params.length ? stmt.bind(...params.map(param)) : stmt).all();
  return (results || []).map(row);
}
