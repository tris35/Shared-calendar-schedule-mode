// 登录检查 + 这次请求的资料（我是谁、现在用哪个日历、我的权限…）
// AuthGuard 先建好 ApiContext，控制器用 @Ctx() 拿到。
import crypto from "node:crypto";
import { CanActivate, createParamDecorator, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request as ExReq } from "express";
import { apiBase, later } from "../lib/env.mts";
import { putPhoto } from "../lib/photos.mts";
import * as db from "../lib/db.mts";
import * as dash from "../lib/dashboard.mts";
import * as rep from "../lib/repeat.mts";
import { getSettings, photoSignature, avatarSignature } from "../lib/settings.mts";
import { syncEvent, deleteGoogleEvents, mainUrl } from "../lib/gcal.mts";
import { currentUser } from "../lib/auth.mts";
import { langFrom, normLang } from "../lib/i18n.mts";
import { fullUrl, headRequest, HttpError, notFound } from "./http.ts";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

// 照片空间上限；用到 80%、95% 通知日历创建者，满了就不能再上传
export const photoLimit = () => (Number(process.env.PHOTO_LIMIT_MB) > 0 ? Number(process.env.PHOTO_LIMIT_MB) : 1024) * 1024 * 1024;
const mb = (b: number) => Math.round(b / 1048576);
export async function checkSpace(adding: number) {
  const { bytes } = await db.photoBytes();
  if (bytes + adding > photoLimit()) throw new Error("照片空间已满，请联络管理员");
}
export async function warnSpace() {
  const { bytes } = await db.photoBytes(), pct = bytes / photoLimit();
  if (pct < 0.8) return;
  const level = pct >= 0.95 ? 95 : 80;
  const tops = await db.calendarOwnerIds();
  await db.notify(tops, "storage", `照片空间已用 ${Math.round(pct * 100)}%（${mb(bytes)} MB / ${mb(photoLimit())} MB）`, `storage:${level}`, level === 95 ? 24 : 24 * 7);
}
export async function savePhotos(files: File[], eventId: number | null, author: string | null) {
  const out: any[] = [];
  const good = files.filter((f) => f instanceof File && IMAGE_TYPES.has(f.type));
  if (good.some((f) => f.size > MAX_PHOTO_BYTES)) throw new Error("照片太大（上限 4MB）");
  if (good.length) await checkSpace(good.reduce((n, f) => n + f.size, 0));
  for (const f of good) {
    const key = crypto.randomUUID();
    const buf = await f.arrayBuffer();
    await putPhoto(key, buf, f.type);
    out.push({ ...(await db.addPhoto({ event_id: eventId, blob_key: key, mime: f.type, author, size: buf.byteLength })), _buf: buf });
  }
  if (good.length) later(warnSpace());
  return out;
}
export const strip = (rows: any[]) => rows.map(({ _buf, blob_key, ...p }) => p);

/** 头像照片的公开链接（带签名；v 换了照片就换，浏览器可以长久缓存） */
export const avatarUrl = async (u: any, idKey = "id") => (u?.avatar_v ? `${apiBase()}/api/av/${u[idKey]}?v=${u.avatar_v}&s=${await avatarSignature(u[idKey])}` : null);
export const withAvatar = async (rows: any[], idKey = "id") => Promise.all(rows.map(async ({ avatar_v, ...x }: any) => ({ ...x, avatar: await avatarUrl({ ...x, avatar_v }, idKey) })));

/** 不用登录的请求也要知道：语言、主网址、背景同步 Google */
export function baseInfo(req: ExReq) {
  const url = fullUrl(req);
  const siteUrl = mainUrl(url.origin); // 一律用主网址（照片链接、Google 日历里的链接都不会指向测试网址）
  const lang = langFrom(headRequest(req));
  (req as any).lang = lang;
  const sync = (eventId: number | null | undefined) => { if (eventId) later(syncEvent(eventId, siteUrl)); };
  return { url, siteUrl, lang, sync };
}

// 还没有日历（第一次登录的步骤还没做完）时，只能用这些
const NO_CAL_OK = ["auth", "calendars", "join", "notifications", "admin-request", "settings"];

export class ApiContext {
  url!: URL; siteUrl!: string; lang!: string;
  sync!: (eventId: number | null | undefined) => void;
  me: any; who!: string;
  myCals: any[] = [];
  cur: any; calId!: number;
  templates: any[] = []; labelList: any[] = [];

  static async build(req: ExReq): Promise<ApiContext> {
    const c = new ApiContext();
    Object.assign(c, baseInfo(req));
    const hr = headRequest(req);
    c.me = await currentUser(hr, c.url);
    await getSettings(); // 载入在 App 里加的管理员
    c.who = c.me.name;
    if (!req.headers["x-lang"]) { c.lang = normLang(c.me.lang); (req as any).lang = c.lang; }
    c.myCals = await db.listMyCalendars(c.me.id);
    const r = c.url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean)[0];
    const wantCal = Number(req.headers["x-cal"] || c.url.searchParams.get("cal") || 0);
    if (!c.myCals.length && !NO_CAL_OK.includes(r)) throw new HttpError(409, "请先建立或加入日历");
    c.cur = c.myCals.find((x) => x.id === wantCal) || c.myCals[0] || { id: 0, role: "viewer" };
    c.calId = c.cur.id;
    c.templates = dash.calTemplates(c.cur);
    c.labelList = dash.calLabels(c.cur);
    return c;
  }

  // 每个日历自己管理：创建者 = 老板（什么都可以）；管理员由创建者在这个日历里选
  adminIn(cid: number | null) { const c = this.myCals.find((x) => x.id === cid); return !!c && (c.role === "owner" || !!c.is_admin); }
  calAdmin() { return this.adminIn(this.calId); }
  mustCalAdmin() { if (!this.calAdmin()) throw new HttpError(403, "只有管理员或日历创建者可以设定"); }
  mustOwner() { if (this.cur.role !== "owner") throw new HttpError(403, "只有日历创建者可以设定"); }
  mustEdit() { if (this.cur.role === "viewer") throw new HttpError(403, "你只能查看这个日历"); }
  roleIn(cid: number | null) { return this.myCals.find((c) => c.id === cid)?.role as string | undefined; }
  act(action: string, title: string | null = null, eventId: number | null = null, cid: number | null = this.calId || null, eventIds: number[] | null = null) {
    return db.logActivity(cid, this.me.id, action, title, eventId, eventIds);
  }
  async tzOf() { return this.cur.timezone || (await getSettings()).timezone || "Asia/Kuala_Lumpur"; }

  // 生日：在每个日历用名字是「生日」的标签
  birthdayLabel(cals: any[]) {
    return (cid: number) => {
      const c = cals.find((x: any) => x.id === cid);
      const l = dash.calLabels(c).find((x: any) => /生日|birthday/i.test(x.name));
      return l ? { id: l.id, color: l.color } : null;
    };
  }
  async refreshBirthdays(userId: number) {
    later(deleteGoogleEvents((await db.deleteFutureBirthdays(userId)) as any));
    for (const eid of await db.ensureBirthdays(await this.tzOf(), this.birthdayLabel(await db.listMyCalendars(userId)), userId)) this.sync(eid);
  }

  // 行程一定要在我有加入的日历里；要修改的话不能是「只能查看」
  async needEvent(eid: number, write: boolean) {
    const e: any = await db.getEvent(eid);
    if (!e || e.deleted_at || !this.roleIn(e.calendar_id)) notFound();
    if (write && this.roleIn(e.calendar_id) === "viewer") throw new HttpError(403, "你只能查看这个日历");
    return e;
  }
  // 负责人（Person in charge）：选片 / 了解 一定要选；只能选这个日历里的人（包括管理员）
  async resolvePerson(b: any, old: any, ticks: any, creating = false) {
    const tid = ticks ? ticks.template_id : old?.template_id;
    const kind = this.templates.find((t: any) => t.id === tid)?.kind;
    const has = "person_id" in b;
    const pid = has ? (b.person_id ? Number(b.person_id) : null) : old?.person_id ?? null;
    if (has && pid != null && !(await db.listCalendarPeople(this.calId)).some((u: any) => u.id === pid)) throw new Error("无效的负责人");
    if ((kind === "photo" || kind === "sales") && pid == null && (creating || has || ticks)) throw new Error("请选择负责人");
    return has ? { person_id: pid } : {};
  }
  async eventDetail(eid: number) {
    // 同时查（不要一个等一个），打开行程更快
    const [e, g, feed] = await Promise.all([db.getEvent(eid), db.getEventGoogle(eid, this.me.id), db.eventFeed(eid)]);
    if (!e) notFound();
    // 照片用自己的永久连结（跟 Google 日历里的一样，只能看那一张），网址里不放登录钥匙
    for (const f of feed as any[]) if (f.type === "photo") f.url = `${apiBase()}/api/p/${f.id}?s=${await photoSignature(f.id)}`;
    return { ...e, google: g ? { synced_at: g.synced_at, error: g.error } : null, feed, repeat: await rep.ruleFor(e), files: await db.listFiles(eid) };
  }
}

/** 要登录的控制器 / 方法加上 @UseGuards(AuthGuard) */
@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<ExReq>();
    (req as any).api = await ApiContext.build(req);
    return true;
  }
}

/** 控制器参数：这次请求的 ApiContext */
export const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext): ApiContext => ctx.switchToHttp().getRequest().api);
