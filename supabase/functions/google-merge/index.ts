// 一次性工具：把 App 在 tlwsalesmsg「我的日历」建立的副本，合并回 Google 上的原本活动，然后删掉副本。
// 规则：
//   - 原本活动只「加」资料（👤、App 连结、提醒、App 多出来的备注），不删原本的文字
//   - 备注互相冲突时，以 Google 原本的为准（App 里也改成一样）
//   - 只删 App 建立的副本（活动 ID 以 fc 开头、在连接帐号的主日历里），原本活动绝对不删
//   - apply=false：只列出会做什么，不改任何东西
// 呼叫：POST，标头 x-cron-key（跟排程一样），内容 { items: [{ event_id, cal, gid }], apply }
import pg from "npm:pg@8.16.3";
import crypto from "node:crypto";

const pool = new pg.Pool({ connectionString: Deno.env.get("SUPABASE_DB_URL"), max: 2 });
const q = async (text: string, params: any[] = []) => (await pool.query(text, params)).rows;
const API = "https://www.googleapis.com/calendar/v3";
const enc = encodeURIComponent;
const squash = (s: string) => (s || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, "").toLowerCase();
const plain = (s: string) => (s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

async function token(refresh: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refresh, client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!, grant_type: "refresh_token" }),
  });
  const j: any = await r.json();
  if (!j.access_token) throw new Error("Google 授权失败");
  return j.access_token as string;
}

let secret = "";
async function run(items: any[], apply: boolean) {
  const link = (await q("SELECT * FROM google_links WHERE user_id = 1"))[0];
  if (!link) throw new Error("没有连接 Google");
  const tok = await token(link.refresh_token);
  const g = async (path: string, init: RequestInit = {}) => {
    for (let i = 0; ; i++) {
      const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" } });
      if ((r.status === 429 || r.status === 403) && i < 4) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); continue; }
      return r;
    }
  };
  const out: any[] = [];
  for (const it of items) {
    const r: any = { event_id: it.event_id };
    try {
      const e = (await q("SELECT id, title, notes, deleted_at FROM events WHERE id = $1", [it.event_id]))[0];
      if (!e || e.deleted_at) throw new Error("App 里没有这个活动");
      const rows = await q("SELECT * FROM event_google WHERE event_id = $1", [e.id]);
      // App 建立的副本：在连接帐号的主日历、ID 以 fc 开头
      const copies = rows.filter((m: any) => (m.calendar_id || link.calendar_id) === link.calendar_id && String(m.google_event_id).startsWith("fc"));
      const mine = rows.find((m: any) => m.user_id === 1);
      const alreadyLinked = mine && mine.google_event_id === it.gid;
      // 原本活动
      const or = await g(`/calendars/${enc(it.cal)}/events/${enc(it.gid)}`);
      if (!or.ok) throw new Error(`读不到原本活动（${or.status}）`);
      const o: any = await or.json();
      if (o.status === "cancelled") throw new Error("原本活动已被删除");
      if (squash(o.summary) !== squash(e.title)) throw new Error(`标题不一样：Google「${o.summary}」/ App「${e.title}」`);
      r.title = e.title;
      r.copies = copies.map((c: any) => c.google_event_id);
      if (!alreadyLinked) {
        // 副本（App 写的版本：👤 + 备注 + 连结 + 留言）
        const mc = copies.find((c: any) => c.user_id === 1);
        if (!mc) throw new Error("找不到 App 的副本");
        const cr = await g(`/calendars/${enc(link.calendar_id)}/events/${enc(mc.google_event_id)}`);
        if (!cr.ok) throw new Error(`读不到副本（${cr.status}）`);
        const c: any = await cr.json();
        const notes = (e.notes || "").trim(), orig = plain(o.description || "");
        const merged = !notes ? orig : !orig ? notes
          : squash(notes).includes(squash(orig)) ? notes
          : squash(orig).includes(squash(notes)) ? orig
          : orig; // 冲突 → 以 Google 原本为准
        let desc = c.description || "";
        if (merged !== notes) {
          if (notes && desc.includes(notes)) desc = desc.replace(notes, merged);
          else { const i = desc.indexOf("\n"); desc = i >= 0 ? desc.slice(0, i + 1) + merged + "\n" + desc.slice(i + 1) : merged + "\n" + desc; }
        }
        if (orig && !squash(desc).includes(squash(orig))) throw new Error("合并后会少掉原本的文字，没有动");
        r.notes_before = notes; r.notes_after = merged; r.original_desc = orig; r.new_desc = desc;
        if (apply) {
          if (merged !== notes) await q("UPDATE events SET notes = $2 WHERE id = $1", [e.id, merged || null]);
          const patch = { description: desc, reminders: c.reminders, extendedProperties: { private: { familyCalendarId: String(e.id) } } };
          const pr = await g(`/calendars/${enc(it.cal)}/events/${enc(it.gid)}`, { method: "PATCH", body: JSON.stringify(patch) });
          if (!pr.ok) throw new Error(`改原本活动失败（${pr.status}）`);
          const saved: any = await pr.json();
          await q(`UPDATE event_google SET google_event_id = $3, calendar_id = $4, etag = $5, error = NULL, synced_at = NOW(), seen_at = NOW()
                   WHERE event_id = $1 AND user_id = $2`, [e.id, 1, it.gid, it.cal, saved.etag || null]);
        }
      }
      if (apply) {
        // App 给这个活动的副本 ID 是固定的：上次中途被打断、对应已经改掉的副本也找得到
        const fixed = { user_id: 1, google_event_id: `fc${crypto.createHash("sha256").update(`${secret}:1`).digest("hex").slice(0, 10)}e${e.id}` };
        if (!copies.some((c: any) => c.google_event_id === fixed.google_event_id)) copies.push(fixed);
        for (const c of copies) {
          const dr = await g(`/calendars/${enc(link.calendar_id)}/events/${enc(c.google_event_id)}`, { method: "DELETE" });
          if (!dr.ok && dr.status !== 404 && dr.status !== 410) throw new Error(`删副本失败（${dr.status}）`);
          if (c.user_id !== 1) await q("DELETE FROM event_google WHERE event_id = $1 AND user_id = $2", [e.id, c.user_id]);
        }
        r.done = true;
      }
    } catch (err: any) { r.error = String(err?.message || err); }
    out.push(r);
  }
  return out;
}

// 修正：同步互相干扰时，「👤 名字」和「在共享日历中打开」被重复写进原本活动的说明 → 只拿掉重复的那几行
const LINK_TEXT = "在共享日历中打开（看照片、留言）";
function cleanDesc(d: string) {
  const lines = d.split("\n");
  let seenOwner = false;
  const out = lines.filter((x) => {
    if (x.startsWith("👤")) { if (seenOwner) return false; seenOwner = true; return true; }
    return x.trim() !== LINK_TEXT; // 纯文字那一行（真正的连结是 <a ...> 那一行，保留）
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
async function fixDesc(items: any[], apply: boolean) {
  const link = (await q("SELECT * FROM google_links WHERE user_id = 1"))[0];
  const tok = await token(link.refresh_token);
  const out: any[] = [];
  for (const it of items) {
    const r: any = { event_id: it.event_id };
    try {
      const path = `${API}/calendars/${enc(it.cal)}/events/${enc(it.gid)}`;
      const o: any = await (await fetch(path, { headers: { Authorization: `Bearer ${tok}` } })).json();
      const d = o.description || "";
      const c = cleanDesc(d);
      if (c !== d) {
        r.before = d; r.after = c;
        if (apply) {
          const pr = await fetch(path, { method: "PATCH", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: JSON.stringify({ description: c }) });
          if (!pr.ok) throw new Error(`改不了（${pr.status}）`);
          r.fixed = true;
        }
      }
    } catch (err: any) { r.error = String(err?.message || err); }
    out.push(r);
  }
  return out;
}

// 拿掉「在共享日历中打开（看照片、留言）」那一行（没有照片、留言的活动不需要），其他文字不动
const LINK_RE = /在共享日[历曆]中打[开開]（看照片、留言）|Open in Shared Calendar \(photos, comments\)/;
function stripLinkLine(d: string) {
  const out = d.split("\n").filter((x) => !LINK_RE.test(x));
  return out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
}
async function stripLink(items: any[], apply: boolean) {
  const link = (await q("SELECT * FROM google_links WHERE user_id = 1"))[0];
  const tok = await token(link.refresh_token);
  const call = async (url: string, init: RequestInit = {}) => {
    for (let i = 0; ; i++) {
      const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" } });
      if ((r.status === 429 || r.status === 403) && i < 4) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); continue; }
      return r;
    }
  };
  const out: any[] = [];
  for (const it of items) {
    const r: any = { event_id: it.event_id };
    try {
      const path = `${API}/calendars/${enc(it.cal)}/events/${enc(it.gid)}`;
      const gr = await call(path);
      if (gr.status === 404 || gr.status === 410) { r.missing = true; out.push(r); continue; }
      if (!gr.ok) throw new Error(`读不到（${gr.status}）`);
      const o: any = await gr.json();
      if (o.status === "cancelled") { r.missing = true; out.push(r); continue; }
      const d = o.description || "";
      const c = stripLinkLine(d);
      if (c !== d) {
        r.changed = true;
        if (apply) {
          const pr = await call(path, { method: "PATCH", body: JSON.stringify({ description: c }) });
          if (!pr.ok) throw new Error(`改不了（${pr.status}）`);
          const saved: any = await pr.json();
          await q("UPDATE event_google SET etag = $3 WHERE event_id = $1 AND google_event_id = $2", [it.event_id, it.gid, saved.etag || null]);
          r.fixed = true;
        } else { r.before = d; r.after = c; }
      }
    } catch (err: any) { r.error = String(err?.message || err); }
    out.push(r);
  }
  return out;
}

Deno.serve(async (req) => {
  const kv = (await q("SELECT value FROM kv WHERE key = 'app'"))[0]?.value || {};
  const got = req.headers.get("x-cron-key") || "";
  const want = String(kv.cronKey || "");
  secret = String(kv.secret || "");
  if (!want || got.length !== want.length || !crypto.timingSafeEqual(new TextEncoder().encode(got), new TextEncoder().encode(want)))
    return new Response("forbidden", { status: 403 });
  try {
    const { items = [], apply = false, mode = "" } = await req.json();
    if (mode === "striplink") return Response.json({ ok: true, apply, results: await stripLink(items, !!apply) });
    if (mode === "fixdesc") return Response.json({ ok: true, apply, results: await fixDesc(items, !!apply) });
    return Response.json({ ok: true, apply, results: await run(items, !!apply) });
  } catch (e: any) {
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
});
