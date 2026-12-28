// 平常每半天检查一次；有问题时每 15 分钟检查一次（排程每 15 分钟叫一次，用 healthDue 决定要不要真的检查）。看 Supabase / Cloudflare / GitHub 的状态页、资料库和照片空间；
// 有问题或维修 → 寄信给 ALERT_EMAIL（修好了再寄一次）；结果存在 kv "health"，App 用 /api/health 读来显示维修通知
import * as db from "./db.mts";
import { ALERT_EMAIL, alertOnce, mailReady, sendMail } from "./mail.mts";
import { minClient } from "./client.mts";

type Problem = { id: string; svc: string; name: string; impact: string; kind: "incident" | "maintenance"; at: string; url: string; reason?: string; parts?: string[]; app?: "yes" | "no" | "maybe" };

// Supabase 里 App 用到的部分：伺服器程式（Edge Functions）、资料库、连线、API，和我们的地区（新加坡 ap-southeast-1）
// 其他（网站后台 Dashboard、Supabase 自己的登录 Auth、Storage、Realtime…）App 没有用，坏了也不影响
const SUPABASE_USED = /edge ?function|database|postgres|pooler|supavisor|api gateway|data api|rest|ap-southeast-1|singapore|southeast asia|all regions/i;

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
  // 原因：官方最新一则说明；影响的部分：官方列出的元件
  const more = (x: any) => {
    const parts = (x.components || []).map((c: any) => String(c.name || "")).filter(Boolean);
    const upd = [...(x.incident_updates || [])].sort((a: any, b: any) => Date.parse(b.created_at || b.display_at || 0) - Date.parse(a.created_at || a.display_at || 0))[0];
    const reason = String(upd?.body || "").replace(/\s+/g, " ").trim().slice(0, 400);
    const app: Problem["app"] = src.match ? "yes" : !parts.length ? "maybe" : parts.some((n: string) => SUPABASE_USED.test(n)) ? "yes" : "no";
    return { reason, parts, app };
  };
  for (const i of d?.incidents || []) if (rel(i)) out.push({ id: `${src.svc}:${i.id}`, svc: src.svc, name: i.name, impact: i.impact || "minor", kind: "incident", at: i.created_at, url: i.shortlink || src.page, ...more(i) });
  for (const m of d?.scheduled_maintenances || []) {
    if (!rel(m) || m.status === "completed") continue;
    const start = Date.parse(m.scheduled_for || ""), end = Date.parse(m.scheduled_until || "");
    if (m.status !== "in_progress" && !(start - now < 3 * 86400_000)) continue;
    if (end && end < now) continue;
    out.push({ id: `${src.svc}:${m.id}`, svc: src.svc, name: m.name, impact: m.status === "in_progress" ? "maintenance" : "planned", kind: "maintenance", at: m.scheduled_for, url: m.shortlink || src.page, ...more(m) });
  }
  return out;
}

async function fetchJson(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const pageOf = (p: Problem) => SOURCES.find((s) => s.svc === p.svc)?.page || p.url;
/** 寄给管理信箱的信：原因、影响的部分、App 会不会受影响、怎么解决 */
const APP_LINE = { yes: "会。用户打开 App 会看到「系统维修中」，可能不能存东西。", no: "不会。坏的是 App 没有用到的部分，App 照常可以用。", maybe: "可能会。官方还没写清楚是哪个部分。" };
const SUBJ = { yes: "App affected", no: "App OK", maybe: "App may be affected" };
export function alertText(p: Problem, now = Date.now()) {
  const app = p.app || "maybe", maint = p.kind === "maintenance";
  const what = maint ? `Maintenance ${p.impact === "planned" ? "planned" : "in progress"}` : `Problem (${p.impact})`;
  const fix = app === "no"
    ? "不用做什么。这是 " + p.svc + " 自己的问题，他们会修好；修好后会再寄一封信。"
    : maint
      ? "不用做什么。维修期间 App 可能暂时不能用，维修完会自动恢复。可以先提醒同事这段时间不要在 App 存重要资料。"
      : "我们这边改不了，要等 " + p.svc + " 修好（通常几十分钟到几小时）。修好后 App 会自动恢复，也会再寄一封信。急的话，同事可以先用手机里已经打开过的资料（只能看，不能存），或先记在别的地方，恢复后再补进 App。";
  return {
    subject: `[Shared Calendar] ${p.svc}: ${what} · ${SUBJ[app]}`,
    text: [
      `${p.svc}：${p.name}`,
      `时间：${fmt(p.at)}（马来西亚时间）`,
      `原因：${p.reason || "官方还没写原因"}`,
      `影响的部分：${p.parts?.length ? p.parts.join("、") : "官方没写"}`,
      `App 会受影响吗：${APP_LINE[app]}`,
      `解决方法：${fix}`,
      `Reference：${p.svc} 官方网站（${pageOf(p)}）`,
    ].join("\n"),
  };
}
export function fixedText(p: Problem, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - Date.parse(p.at)) / 60000));
  const dur = mins >= 120 ? `约 ${Math.round(mins / 60)} 小时` : `约 ${mins} 分钟`;
  return {
    subject: `[Shared Calendar] ${p.svc}: Fixed`,
    text: [
      `${p.svc}：${p.name}`,
      `已恢复正常（问题持续${dur}）`,
      `原因：${p.reason || "官方没写原因"}`,
      `App：${p.app === "no" ? "这次没有受影响。" : "已恢复，不用做什么。"}`,
      `Reference：${p.svc} 官方网站（${pageOf(p)}）`,
    ].join("\n"),
  };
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
      const m = alertText(p, now);
      const ok = await alertOnce(`health:${p.id}`, 24 * 30, [ALERT_EMAIL], m.subject, m.text);
      if (ok) sent.push(p.id);
    }
    // 修好了 → 寄一次
    const nowIds = new Set(problems.map((p) => p.id));
    for (const p of (prev.problems || []) as Problem[]) {
      if (nowIds.has(p.id) || p.kind === "maintenance") continue;
      // 上次检查存的就是最新的原因
      try { const m = fixedText(p, now); await sendMail([ALERT_EMAIL], m.subject, m.text); sent.push(`fixed:${p.id}`); } catch (e) { console.error("[health] mail", e); }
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
  // App 没用到的部分坏了（例如 Supabase 后台登录）→ 不给用户看「维修中」
  const live = (h.problems || []).filter((p: Problem) => (p.kind === "incident" || p.impact === "maintenance") && p.app !== "no");
  const problems = live.map((p: Problem) => ({ id: p.id, svc: p.svc, name: p.name, impact: p.impact, url: p.url }));
  // 旧网页已经不能修改 → 用它现有的通知条提醒重新打开（新网页带 x-client: 2，不会收到）
  if (req && minClient() >= 2 && req.headers.get("x-client") !== "2") {
    const zh = (req.headers.get("x-lang") || "").startsWith("zh");
    problems.unshift({ id: "client:update", svc: zh ? "请关掉 App 再打开。旧版" : "Please close and reopen the app. The old version", name: "Update", impact: "minor", url: "" });
  }
  return { ok: true, checked: h.checked || null, problems };
}
