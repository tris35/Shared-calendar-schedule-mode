// 我的帐号、App 设定、通知、最新动态、申请管理员、Claude 助手
import { Body, Controller, Delete, Get, Param, Patch, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { Request as ExReq } from "express";
import { Buffer } from "node:buffer";
import { apiBase, later } from "../lib/env.mts";
import * as db from "../lib/db.mts";
import { getSettings, sign } from "../lib/settings.mts";
import { chat, claudeEnabled } from "../lib/claude.mts";
import { syncEvent, deleteGoogleEvents, clientCredentials, redirectUri, mainUrl } from "../lib/gcal.mts";
import { changePassword, publicUser } from "../lib/auth.mts";
import { normLang, LANG_CODES, desc } from "../lib/i18n.mts";
import { ApiContext, AuthGuard, Ctx, avatarUrl, savePhotos, strip, withAvatar } from "../common/context.ts";
import { Post, readForm } from "../common/http.ts";

@Controller("api")
@UseGuards(AuthGuard)
export class AccountController {
  @Get("auth/me")
  async me(@Ctx() c: ApiContext) {
    const { me, calId } = c;
    const gu = calId ? await db.linkUserFor(me.id, calId) : null;
    const link = gu ? await db.getGoogleLink(gu) : null; // 我在这个日历的 Google 连接
    // 这个日历和哪个 Gmail 同步、谁连的（每个人都看得到）
    const cs: any = calId ? await db.calendarSyncLink(calId) : null;
    return { ...publicUser(me), avatar: await avatarUrl(me), calendarSync: cs ? { gmail: cs.gmail, by: cs.name, mine: cs.owner_id === me.id } : null, google: link ? { gmail: link.gmail, appCalendarId: link.app_calendar_id ?? null, calendarName: link.calendar_name || desc(normLang(me.lang), "calendar") } : null };
  }

  // 注册到一半按「返回登录」→ 这个帐号不算注册（只限还没完成设定的帐号）
  @Delete("auth/me")
  async cancelMe(@Ctx() c: ApiContext) {
    if (c.me.onboarded) throw new Error("帐号已经完成设定，不能这样删除");
    return { ok: await db.cancelSignup(c.me.id) };
  }

  // 头像照片：上传（App 已经裁成正方形、缩小）/ 移除
  @Put("auth/me/avatar")
  async setAvatar(@Ctx() c: ApiContext, @Body() b: any) {
    const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ""));
    if (!m) throw new Error("照片格式不支持");
    const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
    if (bytes.length > 300 * 1024) throw new Error("照片太大");
    const u2: any = await db.setAvatar(c.me.id, bytes, m[1]);
    return { ...publicUser({ ...u2, lang: c.me.lang }), avatar: await avatarUrl(u2) };
  }

  @Delete("auth/me/avatar")
  async clearAvatar(@Ctx() c: ApiContext) {
    const u2: any = await db.clearAvatar(c.me.id);
    return { ...publicUser({ ...u2, lang: c.me.lang }), avatar: null };
  }

  // 个人资料：名字、emoji、颜色、生日（只有月和日，可以不填）、时区、语言
  @Patch("auth/me")
  async patchMe(@Ctx() c: ApiContext, @Body() b: any) {
    const { me } = c;
    const out: any = { ...publicUser(me), avatar: await avatarUrl(me) };
    const prof: any = {};
    if (b.name !== undefined) {
      const name = String(b.name || "").trim().slice(0, 40);
      if (!name) throw new Error("请输入名字");
      if (name === db.UNKNOWN_USER) throw new Error("请换一个名字");
      prof.name = name;
    }
    if (b.emoji !== undefined) prof.emoji = String(b.emoji || "").trim().slice(0, 16) || null;
    if (b.color !== undefined) {
      if (b.color && !/^#[0-9a-f]{6}$/i.test(String(b.color))) throw new Error("无效的颜色");
      prof.color = b.color ? String(b.color).toLowerCase() : null;
    }
    if (b.birth_month !== undefined || b.birth_day !== undefined) {
      const m = b.birth_month ? Math.floor(Number(b.birth_month)) : null, d = b.birth_day ? Math.floor(Number(b.birth_day)) : null;
      if ((m == null) !== (d == null)) throw new Error("请选择生日的月和日");
      if (m != null && (!(m >= 1 && m <= 12) || !(d! >= 1 && d! <= new Date(Date.UTC(2024, m, 0)).getUTCDate()))) throw new Error("生日日期不正确");
      prof.birth_month = m; prof.birth_day = d;
    }
    if (b.timezone !== undefined) {
      const tz = String(b.timezone || "");
      if (tz) { try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new Error("无效的时区"); } }
      prof.timezone = tz || null;
    }
    if (b.onboarded !== undefined) prof.onboarded = !!b.onboarded;
    if (["photo", "sales", "rates"].includes(b.tour_seen)) Object.assign(out, { tours_seen: ((await db.addTourSeen(me.id, b.tour_seen)) as any).tours_seen });
    if (Object.keys(prof).length) {
      const u2: any = await db.setProfile(me.id, prof);
      Object.assign(out, publicUser({ ...u2, lang: me.lang }));
      if (prof.name) for (const cal of c.myCals) await db.ensureMember(prof.name, cal.id);
      // 名字或生日改了 → 以后的生日行程重建（同步到 Google）
      const bdChanged = "birth_month" in prof && (prof.birth_month !== me.birth_month || prof.birth_day !== me.birth_day);
      if (bdChanged || (prof.name && prof.name !== me.name && me.birth_month)) await c.refreshBirthdays(me.id);
    }
    if (b.lang !== undefined && LANG_CODES.includes(b.lang)) {
      await db.setUserLang(me.id, b.lang);
      out.lang = b.lang;
      // 换语言 → 我的 Google 日历说明也换语言
      const gl: any = await db.getGoogleLink(me.id);
      if (gl) later((async () => {
        for (const e of await db.listEvents({ from: new Date(Date.now() - 60 * 86400000).toISOString(), calendarId: gl.app_calendar_id ?? -1 })) await syncEvent(e.id, c.siteUrl, me.id);
      })());
    }
    return out;
  }

  @Post("auth/password")
  password(@Ctx() c: ApiContext, @Body() b: any) { return changePassword(c.me, b); }

  @Get("config")
  async config(@Ctx() c: ApiContext) {
    const s = await getSettings();
    const { cur } = c;
    return { admin: c.calAdmin(), calAdmin: c.calAdmin(), calendarName: cur.name || "", claude: claudeEnabled(), timezone: cur.timezone || s.timezone, labels: db.LABELS, labelNames: cur.label_names || {}, labelList: c.labelList, templates: c.templates, calendarId: c.calId, calendarRole: cur.role, googleLoginReady: !!clientCredentials(), siteUrl: mainUrl(c.siteUrl), googleRedirectUri: redirectUri() };
  }

  @Get("settings")
  async settings(@Ctx() c: ApiContext) {
    const s = await getSettings();
    return { timezone: c.cur.timezone || s.timezone, icsUrl: `${apiBase()}/api/cal/${await sign("ics")}.ics?lang=${encodeURIComponent(normLang(c.me.lang))}` };
  }

  // 时区只有日历创建者可以改（只改这个日历）
  @Put("settings/timezone")
  async timezone(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustOwner();
    const tz = String(b.timezone || "");
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new Error("无效的时区"); }
    await db.setCalendarTz(c.calId, tz);
    return { ok: true, timezone: tz };
  }

  // 员工申请成为管理员 → 通知日历创建者
  @Get("admin-request")
  async adminRequest(@Ctx() c: ApiContext) {
    return { admin: c.calAdmin(), request: c.calId ? await db.myAdminRequest(c.me.id, c.calId) : null };
  }

  @Post("admin-request")
  async askAdmin(@Ctx() c: ApiContext) {
    if (c.calAdmin()) return { admin: true };
    if (!c.calId) throw new Error("请先建立或加入日历");
    const rid = await db.createAdminRequest(c.me.id, c.calId);
    if (rid) await db.notify([c.cur.owner_id].filter(Boolean), "admin_request", `${c.me.name}（${c.me.email}）申请成为「${c.cur.name || ""}」的管理员`, `admin_request:${rid}`);
    return { admin: false, request: await db.myAdminRequest(c.me.id, c.calId) };
  }

  // 通知（弹出 + 声音）
  @Get("notifications")
  async notifications(@Ctx() c: ApiContext) {
    const items = await db.listNotifications(c.me.id);
    return { items, unread: items.filter((x: any) => !x.read_at).length };
  }

  @Post("notifications/read")
  async readNotifications(@Ctx() c: ApiContext, @Body() b: any) {
    await db.readNotifications(c.me.id, Number(b.upTo) || 0);
    return { ok: true };
  }

  // 最新动态（所有人）
  @Get("activity/unread")
  async activityUnread(@Ctx() c: ApiContext) { return { unread: await db.activityUnread(c.me.id, [c.calId]) }; }

  @Post("activity/seen")
  async activitySeen(@Ctx() c: ApiContext, @Body() b: any) {
    await db.setActivitySeen(c.me.id, Math.floor(Number(b.upTo) || 0));
    return { ok: true };
  }

  @Get("activity/:id/events")
  activityEvents(@Ctx() c: ApiContext, @Param("id") id: string) { return db.activityEvents(Number(id), [c.calId]); }

  @Get("activity")
  async activity(@Ctx() c: ApiContext, @Query("before") before?: string) {
    return withAvatar(await db.listActivity([c.calId], Number(before) || null), "user_id");
  }

  // Claude 助手：文字 + 照片
  @Post("chat")
  async chat(@Ctx() c: ApiContext, @Req() req: ExReq) {
    const form = await readForm(req);
    const history = JSON.parse(String(form.get("history") || "[]"));
    const saved = await savePhotos(form.getAll("photos") as File[], null, c.who);
    const { timezone } = await getSettings();
    const reply = await chat(history, String(form.get("message") || ""),
      saved.map((p: any) => ({ id: p.id, mime: p.mime, data: Buffer.from(p._buf).toString("base64") })), timezone, c.who, c.lang as any,
      { changed: (eid: number) => c.sync(eid), deleted: (m: any) => later(deleteGoogleEvents(m)),
        calendarId: c.calId, readable: c.myCals.map((x) => x.id), writable: c.myCals.filter((x) => x.role !== "viewer").map((x) => x.id) });
    return { reply, photos: strip(saved) };
  }
}
