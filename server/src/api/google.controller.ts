// 我的 Google 日历：连接、同步哪些日历、读回变更、全部同步
import { Body, Controller, Get, Param, Put, UseGuards } from "@nestjs/common";
import { later } from "../lib/env.mts";
import * as db from "../lib/db.mts";
import { syncEvent, authUrl, disconnect, listSyncCalendars, setCalendarEnabled, switchSyncCalendar, retryFailedSyncs, pullFromGoogle, ensureWatch } from "../lib/gcal.mts";
import { ApiContext, AuthGuard, Ctx } from "../common/context.ts";
import { HttpError, Post } from "../common/http.ts";

@Controller("api/google")
@UseGuards(AuthGuard)
export class GoogleController {
  /** 这个日历的 Google 连接（每个日历可以连不同的 Gmail）；还没连接 → null */
  private link(c: ApiContext) { return db.linkUserFor(c.me.id, c.calId); }
  private async need(c: ApiContext) {
    const gu = await this.link(c);
    if (!gu) throw new Error("这个日历还没连接 Google 日历");
    return gu;
  }

  @Post("connect")
  async connect(@Ctx() c: ApiContext, @Body() b: any) {
    // 这个日历已经有人同步 / 这个 Gmail 已经有人连了 → 不用（也不能）再连接
    const gmail = String(b.gmail || c.me.email).trim().toLowerCase();
    const cs: any = await db.calendarSyncLink(c.calId);
    if (cs && cs.owner_id !== c.me.id) throw new HttpError(409, `这个日历已经由 ${cs.name} 同步 ${cs.gmail}，你不用再连接`);
    if (c.cur.role !== "owner") throw new HttpError(403, "只有日历的创建者可以连接 Google 日历");
    const uid = await db.linkUserForNew(c.me.id, c.calId);
    const taken: any = await db.gmailLinkedBy(gmail, uid);
    if (taken) throw new HttpError(409, `${gmail} 已经由 ${taken.name} 连接到另一个日历`);
    return { url: await authUrl(c.siteUrl, uid, gmail, c.calId) };
  }

  @Post("disconnect")
  async disconnect(@Ctx() c: ApiContext) {
    const gu = await this.link(c);
    if (gu) await disconnect(gu);
    return { ok: true };
  }

  // 我的 Google「我的日历」清单，和每个日历是否同步（勾选）
  @Get("calendars")
  async calendars(@Ctx() c: ApiContext) {
    const gu = await this.link(c);
    return gu ? listSyncCalendars(gu) : [];
  }

  @Put("calendars/:gid")
  async setEnabled(@Ctx() c: ApiContext, @Param("gid") gid: string, @Body() b: any) {
    const gu = await this.need(c);
    const r = await setCalendarEnabled(gu, gid, !!b.enabled);
    later(ensureWatch(gu, c.siteUrl));
    return r;
  }

  // 改成和另一个 Google 日历双向同步（例如「拍摄」）
  @Post("sync-calendar")
  async switchCalendar(@Ctx() c: ApiContext, @Body() b: any) {
    const gu = await this.need(c);
    const r = await switchSyncCalendar(gu, String(b.calendarId || ""));
    later(ensureWatch(gu, c.siteUrl));
    return r;
  }

  // 从我的 Google「共享日历」读回变更（打开 App 时会呼叫；15 秒内只读一次）
  @Post("pull")
  async pull(@Ctx() c: ApiContext, @Body() b: any) {
    const gu = await this.link(c);
    if (!gu) return { skipped: true };
    const force = !!b.force; // 切换日历后的第一次完整读取：网页会连续呼叫直到 done
    later(ensureWatch(gu, c.siteUrl)); // 确保 Google 有变更会马上通知（已开通就不做事）
    later(retryFailedSyncs(c.siteUrl, gu)); // 之前同步失败的行程自动再试
    return pullFromGoogle(gu, c.siteUrl, { minSeconds: force ? 0 : 15 });
  }

  // 同步最近 60 天到未来 1 年的行程（每次最多约 45 秒，没做完可再按一次）
  @Post("sync-all")
  async syncAll(@Ctx() c: ApiContext) {
    const gu = await this.need(c);
    const from = new Date(Date.now() - 60 * 86400000).toISOString(), to = new Date(Date.now() + 365 * 86400000).toISOString();
    const gl2: any = await db.getGoogleLink(gu);
    const events = await db.listEvents({ from, to, calendarId: gl2?.app_calendar_id ?? -1 });
    const deadline = Date.now() + 45_000;
    let ok = 0, failed = 0, lastError = "";
    for (const e of events) {
      if (Date.now() > deadline) break;
      // 只补上 Google 还没有的（已经同步好的不重写，避免改掉 Google 上的资料）
      const m: any = await db.getEventGoogle(e.id, gu);
      if (m && !m.error) { ok++; continue; }
      const res: any = await syncEvent(e.id, c.siteUrl, gu);
      if (res.ok) ok++; else if (!res.skipped) { failed++; lastError = res.error; }
    }
    return { total: events.length, ok, failed, lastError, done: ok + failed >= events.length };
  }
}
