// Reports、模板和标签、日历和成员、邀请、管理员、备份、照片空间、People、Members
import crypto from "node:crypto";
import { Body, Controller, Delete, Get, Param, Patch, Put, Res, UseGuards } from "@nestjs/common";
import type { Response as ExRes } from "express";
import { later } from "../lib/env.mts";
import * as db from "../lib/db.mts";
import * as dash from "../lib/dashboard.mts";
import { getSettings } from "../lib/settings.mts";
import { buildBackup } from "../lib/backup.mts";
import { ensureWatch, mainUrl } from "../lib/gcal.mts";
import { ApiContext, AuthGuard, Ctx, photoLimit, withAvatar } from "../common/context.ts";
import { HttpError, notFound, Post } from "../common/http.ts";

/** 下载备份（events.csv / backup.json） */
function sendBackup(res: ExRes, b: { csv: string; json: string; stamp: string }, csv: boolean) {
  res.set({
    "Content-Type": csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="the-legend-${csv ? "events" : "backup"}-${b.stamp}.${csv ? "csv" : "json"}"`,
  }).end(csv ? b.csv : b.json);
}

@Controller("api")
@UseGuards(AuthGuard)
export class TeamController {
  // ---------- Reports（金额）：只给创建者和管理员看 ----------
  @Get("dashboard")
  async dashboard(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    const { calId, templates } = c;
    const tz = await c.tzOf();
    const [rows, manual, rates, fixedAll] = await Promise.all([db.dashEvents(calId, dash.DASH_START, tz), db.dashManual(calId), db.dashRates(calId), db.getKv("dash_fixed")]);
    // 固定数据（例如 2026 年 10、11 月）：只能在资料库改，App 里没有人能改；那几个月不算行程
    const fixed = ((fixedAll as any) || {})[String(calId)] || {};
    const live = rows.filter((x: any) => !fixed[String(x.date).slice(0, 7)]);
    const people = (await db.listCalendarPeople(calId)).map((u: any) => ({ id: u.id, name: u.name }));
    return { ...dash.buildEvents(live, manual, templates), fixed, rates: dash.rateHistory(rates), admin: c.calAdmin(), canEdit: c.cur.role !== "viewer", templates, people, dataStart: dash.DASH_START };
  }

  // 管理员：把活动排除在分析之外 / 加回来（日历和 Google 日历都不变）
  @Put("dashboard/exclude")
  async exclude(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustCalAdmin();
    const eid = Number(b.id);
    if ((await c.needEvent(eid, false)).calendar_id !== c.calId) notFound();
    await db.setDashExcluded(eid, !!b.excluded);
    return { ok: true, id: eid, excluded: !!b.excluded };
  }

  @Put("dashboard/rates")
  async saveRate(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustCalAdmin();
    await db.saveDashRate(c.calId, dash.cleanRate(b), c.who);
    return { rates: dash.rateHistory(await db.dashRates(c.calId)) };
  }

  @Delete("dashboard/rates")
  async deleteRate(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    const q = c.url.searchParams;
    if (!(await db.deleteDashRate(c.calId, String(q.get("brand")), String(q.get("cat")), String(q.get("from"))))) notFound();
    return { rates: dash.rateHistory(await db.dashRates(c.calId)) };
  }

  // ---------- 模板和标签 ----------
  // 模板：固定 3 个，管理员只能改名字
  @Put("event-templates")
  async templates(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustCalAdmin();
    const list = dash.renameTemplates(c.templates, b.templates);
    await db.setCalendarTemplates(c.calId, list);
    for (const t of list) { const o = c.templates.find((x: any) => x.id === t.id); if (o && o.name !== t.name) await c.act("template_renamed", `${o.name} → ${t.name}`); }
    return { templates: list };
  }

  // 标签：管理员可以改 / 删；新增行程时每个人都可以按「+」加一个
  @Put("label-list")
  async labels(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustCalAdmin();
    const list = dash.cleanLabels(b.labels);
    await db.setCalendarLabels(c.calId, list);
    return { labelList: list };
  }

  @Post("label-list")
  async addLabel(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustEdit();
    const list = dash.cleanLabels([...c.labelList, { name: b.name, color: b.color, template_id: b.template_id || null }]);
    if (list.length > 60) throw new Error("标签太多了");
    await db.setCalendarLabels(c.calId, list);
    await c.act("label_added", list[list.length - 1].name);
    return { labelList: list, label: list[list.length - 1] };
  }

  // ---------- 日历：我的日历清单、改名、成员、邀请 ----------
  @Get("calendars")
  calendars(@Ctx() c: ApiContext) {
    return { current: c.calId, calendars: c.myCals.map((x) => ({ id: x.id, name: x.name, color: x.color || null, role: x.role, members: x.member_count })) };
  }

  // 另外建立一个新日历
  @Post("calendars")
  async createCalendar(@Ctx() c: ApiContext, @Body() nb: any) {
    const nid = await db.createCalendar(String(nb.name || ""), c.me.id, nb.color ? String(nb.color) : null);
    await db.ensureMember(c.me.name, nid);
    await db.logActivity(nid, c.me.id, "calendar_created", null, null);
    for (const eid of await db.ensureBirthdays(await c.tzOf(), c.birthdayLabel(await db.listMyCalendars(c.me.id)), c.me.id)) c.sync(eid);
    return { id: nid };
  }

  /** 我在这个日历的角色（不在里面 → 找不到） */
  private roleOf(c: ApiContext, cid: number) {
    const role = c.roleIn(cid);
    if (!role) notFound();
    return role!;
  }
  private ownerOnly(role: string) { if (role !== "owner") throw new HttpError(403, "只有日历拥有者可以这样做"); }

  @Patch("calendars/:cid")
  async rename(@Ctx() c: ApiContext, @Param("cid") cs: string, @Body() b: any) {
    const cid = Number(cs);
    this.ownerOnly(this.roleOf(c, cid));
    await db.renameCalendar(cid, String(b.name || ""));
    return { ok: true };
  }

  // 把创建者（和 Google 同步）交给另一个成员；原本的人变成管理员
  @Post("calendars/:cid/transfer")
  async transfer(@Ctx() c: ApiContext, @Param("cid") cs: string, @Body() b: any) {
    const cid = Number(cs);
    this.ownerOnly(this.roleOf(c, cid));
    const to = Number(b.userId);
    const target: any = (await db.listCalendarPeople(cid)).find((u: any) => u.id === to);
    if (!target || to === c.me.id) throw new Error("请选择这个日历里的另一个人");
    const moved = await db.transferCalendar(cid, c.me.id, to);
    await db.setCalendarAdmin(cid, c.me.id, true); // 交出去以后自己还是这个日历的管理员
    if (moved) later(ensureWatch(moved, c.siteUrl));
    await db.notify([to], "transfer", `${c.me.name} 把「${(c.myCals.find((x) => x.id === cid) || {}).name || ""}」的创建者${moved ? "和 Google 同步" : ""}交给了你`, `transfer:${cid}`);
    await db.logActivity(cid, c.me.id, "calendar_transferred", target.name, null);
    return { ok: true, google: !!moved };
  }

  @Get("calendars/:cid/people")
  people(@Ctx() c: ApiContext, @Param("cid") cs: string) {
    const cid = Number(cs);
    this.roleOf(c, cid);
    return db.listCalendarPeople(cid);
  }

  @Patch("calendars/:cid/people/:uid")
  async setRole(@Ctx() c: ApiContext, @Param("cid") cs: string, @Param("uid") us: string, @Body() b: any) {
    const cid = Number(cs);
    this.ownerOnly(this.roleOf(c, cid));
    const nr = b.role === "viewer" ? "viewer" : "editor";
    return { ok: await db.setCalendarRole(cid, Number(us), nr) };
  }

  @Delete("calendars/:cid/people/:uid")
  async removePerson(@Ctx() c: ApiContext, @Param("cid") cs: string, @Param("uid") us: string) {
    const cid = Number(cs), uid = Number(us);
    const role = this.roleOf(c, cid);
    if (uid !== c.me.id) { // 自己可以离开；移除别人：创建者，或管理员（管理员不能移除其他管理员）
      if (!c.adminIn(cid)) throw new HttpError(403, "只有管理员或日历创建者可以移除");
      const u: any = (await db.listCalendarPeople(cid)).find((x: any) => x.id === uid);
      if (u?.admin && role !== "owner") throw new HttpError(403, "只有日历创建者可以移除管理员");
    }
    return { ok: await db.removeCalendarMember(cid, uid) };
  }

  // 邀请：可以编辑的人都可以（只能查看的不行）；只给一个 Gmail 用，3 天有效
  @Post("calendars/:cid/invite")
  async invite(@Ctx() c: ApiContext, @Param("cid") cs: string, @Body() b: any) {
    const cid = Number(cs);
    const role = this.roleOf(c, cid);
    if (role === "viewer") throw new HttpError(403, "你只能查看这个日历");
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("请输入正确的 Email 地址");
    if ((await db.listCalendarPeople(cid)).some((u: any) => String(u.email).toLowerCase() === email)) throw new Error("这个人已经在日历里了");
    const ir = b.role === "viewer" ? "viewer" : "editor";
    const token = crypto.randomUUID().replace(/-/g, "");
    await db.createInvite(cid, ir, c.me.id, token, email);
    return { token, role: ir, email, url: `${mainUrl(c.siteUrl)}/?join=${token}`, expires_at: new Date(Date.now() + 3 * 86400_000).toISOString() };
  }

  // 等待加入：创建者 / 管理员看全部，其他人看自己邀请的
  @Get("calendars/:cid/invites")
  async invites(@Ctx() c: ApiContext, @Param("cid") cs: string) {
    const cid = Number(cs);
    const role = this.roleOf(c, cid);
    if (role === "viewer") return [];
    const canManage = c.adminIn(cid);
    const list = (await db.listInvites(cid)).filter((x: any) => canManage || x.created_by === c.me.id);
    return list.map((x: any) => ({ ...x, url: `${mainUrl(c.siteUrl)}/?join=${x.token}`, mine: x.created_by === c.me.id }));
  }

  @Delete("calendars/:cid/invites/:token")
  async cancelInvite(@Ctx() c: ApiContext, @Param("cid") cs: string, @Param("token") token: string) {
    const cid = Number(cs);
    this.roleOf(c, cid);
    const row: any = await db.getInviteRow(cid, token);
    if (!row || !(c.adminIn(cid) || row.created_by === c.me.id)) notFound();
    return { ok: await db.cancelInvite(cid, token) };
  }

  // 管理员让旧连结全部失效
  @Delete("calendars/:cid/invite")
  async revokeInvites(@Ctx() c: ApiContext, @Param("cid") cs: string) {
    const cid = Number(cs);
    this.roleOf(c, cid);
    if (!c.adminIn(cid)) throw new HttpError(403, "只有管理员或日历创建者可以设定");
    await db.revokeInvites(cid);
    return { ok: true };
  }

  // ---------- 用邀请连结加入 ----------
  private async inviteFor(c: ApiContext, token: string) {
    const inv: any = token ? await db.getInvite(token) : null;
    if (!inv) throw new HttpError(404, "邀请连结无效或已经失效");
    // 邀请只给一个 Gmail：别的帐号不能用
    if (inv.email && String(inv.email).toLowerCase() !== String(c.me.email).toLowerCase()) throw new HttpError(403, "这个邀请不是给你的");
    return inv;
  }

  @Get("join/:token")
  async joinInfo(@Ctx() c: ApiContext, @Param("token") token: string) {
    const inv = await this.inviteFor(c, token);
    return { calendar: inv.calendar_name, role: inv.role };
  }

  @Post(["join", "join/:token"])
  async join(@Ctx() c: ApiContext, @Param("token") tp: string | undefined, @Body() b: any) {
    const token = String(tp || b.token || "");
    const inv = await this.inviteFor(c, token);
    await db.markInviteUsed(token, c.me.id);
    const already = c.roleIn(inv.calendar_id);
    await db.joinCalendar(inv.calendar_id, c.me.id, inv.role);
    await db.ensureMember(c.me.name, inv.calendar_id);
    if (!already) {
      await db.logActivity(inv.calendar_id, c.me.id, "joined", null, null);
      for (const eid of await db.ensureBirthdays(await c.tzOf(), c.birthdayLabel(await db.listMyCalendars(c.me.id)), c.me.id)) c.sync(eid);
    }
    return { id: inv.calendar_id, name: inv.calendar_name, role: inv.role };
  }

  // ---------- 备份：管理员随时下载；每周存下来的也可以下载 ----------
  @Get("admin/backup/info")
  async backupInfo(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    return { lastBackup: (await getSettings()).lastBackup || null, saved: (await db.listBackups(c.calId)).map((x: any) => ({ id: x.id, stamp: x.stamp, at: x.created_at, events: x.counts?.events ?? null })), photoBackup: await db.photoBackupStats() };
  }

  @Get("admin/backup/saved/:bid")
  async savedBackup(@Ctx() c: ApiContext, @Param("bid") bid: string, @Res() res: ExRes) {
    c.mustCalAdmin();
    const b: any = await db.getBackup(Number(bid), c.calId);
    if (!b) notFound();
    sendBackup(res, b, c.url.searchParams.get("format") === "csv");
  }

  @Get("admin/backup")
  async backup(@Ctx() c: ApiContext, @Res() res: ExRes) {
    c.mustCalAdmin();
    sendBackup(res, await buildBackup(c.calId), c.url.searchParams.get("format") === "csv");
  }

  // 照片空间（管理员看）
  @Get("admin/storage")
  async storage(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    const u = await db.photoBytes(c.calId), all = await db.photoBytes();
    return { bytes: u.bytes, count: u.count, limit: photoLimit(), allBytes: all.bytes };
  }

  // ---------- 管理员 ----------
  // 申请成为这个日历的管理员：创建者批准 / 拒绝
  @Get("admin/requests")
  async requests(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    return withAvatar(await db.listAdminRequests(c.calId), "user_id");
  }

  @Post("admin/requests/:rid")
  async decide(@Ctx() c: ApiContext, @Param("rid") rid: string, @Body() b: any) {
    c.mustCalAdmin();
    c.mustOwner();
    const approve = !!b.approve;
    const d: any = await db.decideAdminRequest(Number(rid), approve, c.me.id, c.calId);
    if (!d) notFound();
    if (approve) {
      await db.setCalendarAdmin(c.calId, d.user_id, true);
      await c.act("admin_added", (await db.getUser(d.user_id))?.name || "");
    }
    await db.readNotificationsByRef(`admin_request:${rid}`);
    return { ok: true, requests: await withAvatar(await db.listAdminRequests(c.calId), "user_id") };
  }

  // 管理员名单 = 这个日历里的创建者 + 管理员
  @Get("admin/list")
  async admins(@Ctx() c: ApiContext) {
    c.mustCalAdmin();
    return withAvatar((await db.listCalendarPeople(c.calId)).filter((u: any) => u.admin)
      .map((u: any) => ({ id: u.id, name: u.name, email: u.email, emoji: u.emoji, color: u.color, avatar_v: u.avatar_v, owner: u.role === "owner" })));
  }

  // 创建者设定 / 取消管理员
  @Put("admin/list/:uid")
  setAdmin(@Ctx() c: ApiContext, @Param("uid") uid: string) { return this.toggleAdmin(c, Number(uid), true); }

  @Delete("admin/list/:uid")
  unsetAdmin(@Ctx() c: ApiContext, @Param("uid") uid: string) { return this.toggleAdmin(c, Number(uid), false); }

  private async toggleAdmin(c: ApiContext, uid: number, on: boolean) {
    c.mustCalAdmin();
    c.mustOwner();
    const u: any = (await db.listCalendarPeople(c.calId)).find((x: any) => x.id === uid);
    if (!u || u.role === "owner") notFound();
    await db.setCalendarAdmin(c.calId, uid, on);
    await c.act(on ? "admin_added" : "admin_removed", u.name);
    return { ok: true };
  }

  // ---------- People：日历里的人；管理员可以移除（只移出这个日历，资料保留） ----------
  @Get("people")
  async listPeople(@Ctx() c: ApiContext) { return withAvatar(await db.listCalendarPeople(c.calId)); }

  @Delete("people/:uid")
  async removeFromCalendar(@Ctx() c: ApiContext, @Param("uid") us: string) {
    c.mustCalAdmin();
    const uid = Number(us);
    if (uid === c.me.id) throw new Error("不能移除自己");
    const u: any = (await db.listCalendarPeople(c.calId)).find((x: any) => x.id === uid);
    if (!u) notFound();
    if (u.role === "owner") throw new Error("不能移除日历创建者");
    if (u.admin && c.cur.role !== "owner") throw new HttpError(403, "只有日历创建者可以移除管理员");
    await db.removeCalendarMember(c.calId, uid);
    await c.act("person_removed", u.name);
    return { ok: true };
  }

  // ---------- 成员（旧的名单） ----------
  @Get("members")
  members(@Ctx() c: ApiContext) { return db.listMembers(c.calId); }

  @Post("members")
  createMember(@Ctx() c: ApiContext, @Body() b: any) { c.mustEdit(); return db.createMember(b, c.calId); }

  private async memberFor(c: ApiContext, id: number) {
    const mem: any = await db.getMember(id);
    if (!mem || mem.calendar_id !== c.calId) notFound();
    c.mustEdit();
  }

  @Patch("members/:id")
  async updateMember(@Ctx() c: ApiContext, @Param("id") ids: string, @Body() b: any) {
    const id = Number(ids);
    await this.memberFor(c, id);
    const m = await db.updateMember(id, b);
    if (!m) notFound();
    return m;
  }

  @Delete("members/:id")
  async deleteMember(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    await this.memberFor(c, id);
    return { ok: await db.deleteMember(id) };
  }
}
