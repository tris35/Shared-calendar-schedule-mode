// 平常每半天检查一次；有问题时每 15 分钟检查一次（排程每 15 分钟叫一次，用 healthDue 决定要不要真的检查）。看 Supabase / Cloudflare / GitHub 的状态页、资料库和照片空间；
// 有问题或维修 → 寄信给 ALERT_EMAIL（修好了再寄一次）；结果存在 kv "health"，App 用 /api/health 读来显示维修通知
import * as db from "./db.mts";
import { ALERT_EMAIL, alertOnce, mailReady, sendMail } from "./mail.mts";
import { minClient } from "./client.mts";

type Problem = { id: string; svc: string; name: string; impact: string; kind: "incident" | "maintenance"; at: string; url: string };

// 只看 App 用到的部分：Supabase 全部；Cloudflare 只看 R2（照片）；GitHub 只看 Pages（网页）
export const SOURCES = [
  { svc: "Supabase", url: "https://status.supabase.com/api/v2/summary.json", page: "https://status.supabase.com", match: null as RegExp | null },
  { svc: "Cloudflare", url: "https://www.cloudflarestatus.com/api/v2/summary.json", page: "https://www.cloudflarestatus.com", match: /\bR2\b/i },
  { svc: "GitHub", url: "https://www.githubstatus.com/api/v2/summary.json", page: "https://www.githubstatus.com", match: /\bPages\b/i },
];
const DB_LIMIT = () => (Number(Deno.env.get("DB_LIMIT_MB")) > 0 ? Number(Deno.env.get("DB_LIMIT_MB")) : 500) * 1048576;
const PHOTO_LIMIT = () => (Number(Deno.env.get("PHOTO_LIMIT_MB")) > 0 ? Number(Deno.env.get("PHOTO_LIMIT_MB")) : 10240) * 1048576;

/** 从一个状态页的 summary.json 拿出跟 App 有关的问题 / 维修（维修只看 3 天内） */
export function problemsFrom(src: (typeof SOURCES)[number], d: any, now = Date.now()): Problem[] {
  const rel = (x: any) => !src.match || src.match.test(x.name || "") || (x.components || []).some((c: any) => src.match!.test(c.name || ""));
  const out: Problem[] = [];
  for (const i of d?.incidents || []) if (rel(i)) out.push({ id: `${src.svc}:${i.id}`, svc: src.svc, name: i.name, impact: i.impact || "minor", kind: "incident", at: i.created_at, url: i.shortlink || src.page });
  for (const m of d?.scheduled_maintenances || []) {
    if (!rel(m) || m.status === "completed") continue;
    const start = Date.parse(m.scheduled_for || ""), end = Date.parse(m.scheduled_until || "");
    if (m.status !== "in_progress" && !(start - now < 3 * 86400_000)) continue;
    if (end && end < now) continue;
    out.push({ id: `${src.svc}:${m.id}`, svc: src.svc, name: m.name, impact: m.status === "in_progress" ? "maintenance" : "planned", kind: "maintenance", at: m.scheduled_for, url: m.shortlink || src.page });
  }
  return out;
}

async function fetchJson(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const fmt = (iso: string) => { try { return new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short" }); } catch { return iso; } };

export async function checkHealth(fetcher = fetchJson, now = Date.now()) {
  const prev = ((await db.getKv("health")) as any) || {};
  const problems: Problem[] = [];
  for (const s of SOURCES) {
    try { problems.push(...problemsFrom(s, await fetcher(s.url), now)); }
    catch (e) { // 读不到状态页 → 保留上次的结果（不会误寄「已恢复」）
      console.error(`[health] ${s.svc}`, String((e as any)?.message || e));
      problems.push(...((prev.problems || []) as Problem[]).filter((p) => p.svc === s.svc));
    }
  }
  const prevIds = new Set<string>((prev.problems || []).map((p: Problem) => p.id));
  const sent: string[] = [];
  if (mailReady()) {
    // 新问题 → 寄一次；已经寄过的不再寄
    for (const p of problems) {
      if (prevIds.has(p.id)) continue;
      const what = p.kind === "maintenance" ? `Maintenance ${p.impact === "planned" ? "planned" : "in progress"}` : `Problem (${p.impact})`;
      const ok = await alertOnce(`health:${p.id}`, 24 * 30, [ALERT_EMAIL], `[Shared Calendar] ${p.svc}: ${what}`,
        `${p.svc} — ${p.name}\n${what} · ${fmt(p.at)} (Malaysia time)\n${p.url}\n\n${p.svc} 有${p.kind === "maintenance" ? "维修" : "问题"}，App 可能会受影响。`);
      if (ok) sent.push(p.id);
    }
    // 修好了 → 寄一次
    const nowIds = new Set(problems.map((p) => p.id));
    for (const p of (prev.problems || []) as Problem[]) {
      if (nowIds.has(p.id) || p.kind === "maintenance") continue;
      try { await sendMail([ALERT_EMAIL], `[Shared Calendar] ${p.svc}: Fixed`, `${p.svc} — ${p.name}\nFixed · 已恢复正常`); sent.push(`fixed:${p.id}`); } catch (e) { console.error("[health] mail", e); }
    }
  }
  // 资料库（免费 500 MB）、照片空间（10 GB）：80% / 95% 寄信
  const dbBytes = await db.databaseBytes();
  const { bytes: photoBytes } = await db.photoBytes();
  for (const [name, used, lim] of [["Database", dbBytes, DB_LIMIT()], ["Photo space", photoBytes, PHOTO_LIMIT()]] as const) {
    const pct = used / lim; if (pct < 0.8) continue;
    const level = pct >= 0.95 ? 95 : 80;
    const key = name === "Database" ? `db:${level}` : `storage:${level}`; // 照片的 key 跟上传时的警告一样，不会重复寄
    const to = name === "Database" ? [ALERT_EMAIL] : [ALERT_EMAIL, ...(await db.calendarOwnerEmails())];
    if (await alertOnce(key, level === 95 ? 24 : 24 * 7, to, `[Shared Calendar] ${name} ${Math.round(pct * 100)}%`, `${name} ${Math.round(pct * 100)}% used (${Math.round(used / 1048576)} MB / ${Math.round(lim / 1048576)} MB).`)) sent.push(key);
  }
  const state = { checked: new Date(now).toISOString(), problems };
  await db.setKv("health", state);
  return { ...state, sent, db: dbBytes, photos: photoBytes };
}

/** 要不要检查：上次有问题 → 每次都查（15 分钟）；没问题 → 半天查一次 */
export async function healthDue(now = Date.now()) {
  const h = ((await db.getKv("health")) as any) || {};
  if (!h.checked || (h.problems || []).length) return true;
  return now - Date.parse(h.checked) >= 12 * 3600_000 - 5 * 60_000; // 少 5 分钟，排程晚一点也不会跳过一轮
}

/** 给 App 看的（不用登录）：只给标题、服务名、影响程度，不给任何内部资料 */
export async function publicHealth(req?: Request) {
  const h = ((await db.getKv("health")) as any) || {};
  const live = (h.problems || []).filter((p: Problem) => p.kind === "incident" || p.impact === "maintenance");
  const problems = live.map((p: Problem) => ({ id: p.id, svc: p.svc, name: p.name, impact: p.impact, url: p.url }));
  // 旧网页已经不能修改 → 用它现有的通知条提醒重新打开（新网页带 x-client: 2，不会收到）
  if (req && minClient() >= 2 && req.headers.get("x-client") !== "2") {
    const zh = (req.headers.get("x-lang") || "").startsWith("zh");
    problems.unshift({ id: "client:update", svc: zh ? "请关掉 App 再打开。旧版" : "Please close and reopen the app. The old version", name: "Update", impact: "minor", url: "" });
  }
  return { ok: true, checked: h.checked || null, problems };
}
