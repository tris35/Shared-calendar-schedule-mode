// 活动、照片、附加文件、留言、回收站
import crypto from "node:crypto";
import { Body, Controller, Delete, Get, Param, Patch, Req, Res, UseGuards } from "@nestjs/common";
import type { Request as ExReq, Response as ExRes } from "express";
import { later } from "../lib/env.mts";
import { putPhoto, getPhotoData, deletePhotoData } from "../lib/photos.mts";
import * as db from "../lib/db.mts";
import * as dash from "../lib/dashboard.mts";
import * as rep from "../lib/repeat.mts";
import { syncEvent, syncQueue, deleteGoogleEvents } from "../lib/gcal.mts";
import { ApiContext, AuthGuard, Ctx, checkSpace, savePhotos, warnSpace } from "../common/context.ts";
import { notFound, Post, readForm } from "../common/http.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 附加文件：每个最多 10 MB

@Controller("api")
@UseGuards(AuthGuard)
export class EventsController {
  // ---------- 活动 ----------
  @Get("events")
  list(@Ctx() c: ApiContext) {
    const qs: any = Object.fromEntries(c.url.searchParams);
    return db.listEvents({ from: qs.from, to: qs.to, q: qs.q, calendarId: c.calId });
  }

  @Post("events")
  async create(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustEdit();
    const { templates } = c;
    const ticks = dash.resolveTicks(b, null, templates, true); // 一定要选模板；选片 / 了解要勾选
    const person = await c.resolvePerson(b, null, ticks, true);
    const extra = dash.resolveExtra(b, null, templates.find((x: any) => x.id === ticks?.template_id), true); // 模板自己加的栏位
    dash.applyLabel(b, c.labelList);
    const rule = rep.cleanRule(b.repeat); // 先检查重复设定，不对就不建立
    const e = await db.createEvent({ ...b, calendar_id: c.calId }, c.who);
    await db.setEventExtra(e.id, { ...ticks, ...person, extra, ...("label_id" in b ? { label_id: b.label_id } : {}), created_by_id: c.me.id });
    // 重复：这个是第一次，以后的一起建立（到 3 年后的年底），排队同步到 Google
    if (rule) {
      try { later(syncQueue(await rep.startSeries(e.id, rule, await c.tzOf(), c.me.id), c.siteUrl)); }
      catch (er) { await db.deleteEvent(e.id, c.me.id); throw er; }
    }
    await c.act("event_created", e.title, e.id);
    c.sync(e.id);
    return db.getEvent(e.id);
  }

  // 一次帮很多活动选模板 / Legends 或 WM / 类型 / 负责人（Reports 里没勾选的列表）。回传原本的值，复原时送回来（restore）
  @Post("events/bulk-ticks")
  async bulkTicks(@Ctx() c: ApiContext, @Body() b: any) {
    c.mustEdit();
    const { templates, calId } = c;
    const items = Array.isArray(b.items) ? b.items.slice(0, 1000) : [];
    if (!items.length) throw new Error("请选择活动");
    const restore = !!b.restore;
    const pplIds = restore ? new Set((await db.listCalendarPeople(calId)).map((u: any) => u.id)) : null;
    const before: any[] = [], ids: number[] = [];
    for (const it of items) {
      const eid = Number(it?.id);
      if (!Number.isInteger(eid)) throw new Error("无效的活动");
      if ((await c.needEvent(eid, true)).calendar_id !== calId) throw new Error("只能改这个日历里的活动");
    }
    for (const it of items) {
      const eid = Number(it.id);
      const old: any = await db.getEvent(eid);
      if (!old) continue;
      before.push({ id: eid, template_id: old.template_id ?? null, brand: old.brand ?? null, soft: old.soft ?? null, sales_type: old.sales_type ?? null, person_id: old.person_id ?? null });
      if (restore) {
        // 复原：照原本的值写回去（原本可能就是不完整的，所以不检查）
        const tid = it.template_id && templates.some((t: any) => t.id === it.template_id) ? String(it.template_id) : null;
        await db.setEventExtra(eid, { template_id: tid, brand: dash.BRANDS.includes(it.brand) ? it.brand : null, soft: dash.SOFTS.includes(it.soft) ? it.soft : null, sales_type: dash.SALES_TYPES.includes(it.sales_type) ? it.sales_type : null, person_id: it.person_id && pplIds!.has(Number(it.person_id)) ? Number(it.person_id) : null });
      } else {
        const ticks = dash.resolveTicks(it, old, templates, true);
        const person = await c.resolvePerson(it, old, ticks);
        const owner = !old.created_by_id ? { created_by_id: c.me.id } : {};
        await db.setEventExtra(eid, { ...ticks, ...person, ...owner });
      }
      ids.push(eid);
    }
    // Google：不要一下子全部送出去（Google 会拒绝），排队一个一个同步
    await db.markSyncPending(ids);
    later(syncQueue(ids, c.siteUrl));
    if (!restore) {
      const tn = templates.find((t: any) => t.id === items[0].template_id)?.name || "";
      await c.act("event_template", `${before.length} 个活动 → ${tn}`, null, calId || null, ids);
    }
    return { before };
  }

  // 在时间线发文：文字 + 照片（可只有其中一个）
  @Post("events/:id/posts")
  async post(@Ctx() c: ApiContext, @Param("id") ids: string, @Req() req: ExReq) {
    const id = Number(ids);
    await c.needEvent(id, true);
    if (!(await db.getEvent(id))) notFound();
    const form = await readForm(req);
    const text = String(form.get("text") || "").trim();
    const files = form.getAll("photos") as File[];
    if (!text && !files.length) throw new Error("请输入文字或选择照片");
    if (text) await db.addComment({ event_id: id, author: c.who, body: text });
    await savePhotos(files, id, c.who);
    c.sync(id);
    return c.eventDetail(id);
  }

  @Post("events/:id/sync")
  async syncOne(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    await c.needEvent(id, true);
    return syncEvent(id, c.siteUrl, c.me.id);
  }

  // 附加文件：PDF、Word、Excel…（每个最多 10 MB，算在照片空间里）
  @Post("events/:id/files")
  async addFiles(@Ctx() c: ApiContext, @Param("id") ids: string, @Req() req: ExReq) {
    const id = Number(ids);
    await c.needEvent(id, true);
    if (!(await db.getEvent(id))) notFound();
    const files = ((await readForm(req)).getAll("files") as File[]).filter((f) => f instanceof File && f.size > 0);
    if (!files.length) throw new Error("请选择文件");
    if (files.length > 10) throw new Error("一次最多 10 个文件");
    if (files.some((f) => f.size > MAX_FILE_BYTES)) throw new Error("文件太大（上限 10MB）");
    await checkSpace(files.reduce((n, f) => n + f.size, 0));
    for (const f of files) {
      const key = `files/${crypto.randomUUID()}`;
      await putPhoto(key, await f.arrayBuffer(), f.type || "application/octet-stream");
      await db.addFile({ event_id: id, blob_key: key, name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, author: c.who });
    }
    later(warnSpace());
    c.sync(id);
    return c.eventDetail(id);
  }

  @Get("events/:id")
  async detail(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    await c.needEvent(id, false);
    return c.eventDetail(id);
  }

  @Patch("events/:id")
  async update(@Ctx() c: ApiContext, @Param("id") ids: string, @Body() b: any) {
    const id = Number(ids);
    await c.needEvent(id, true);
    const { templates, me, who } = c;
    const old: any = await db.getEvent(id);
    if (!old) notFound();
    // 重复活动：只改这个 / 这个和以后的 / 全部；repeat = 新的重复设定（没送 = 不变，null = 不重复）
    const scope = old.series_id && ["following", "all"].includes(b.scope) ? b.scope : "one";
    const newRule = "repeat" in b ? rep.cleanRule(b.repeat) : undefined;
    const ticks = dash.resolveTicks(b, old, templates); // 只有送了模板 / 勾选才检查
    const person = await c.resolvePerson(b, old, ticks);
    // 自订栏位：送了栏位或换了模板才检查（只改标题时，不会因为模板后来加了必填栏位而存不了）
    const tid = ticks ? ticks.template_id : old.template_id;
    const exChk = "extra" in b || (ticks && ticks.template_id !== old.template_id);
    const extra = exChk ? { extra: dash.resolveExtra(b, old, templates.find((x: any) => x.id === tid), true) } : {};
    dash.applyLabel(b, c.labelList);
    const e = await db.updateEvent(id, b, who);
    if (!e) notFound();
    // 从 Google 同步进来的行程没有负责人：第一个在网站里选模板的人就是负责人
    const owner = !old.created_by_id && ticks?.template_id ? { created_by_id: me.id } : {};
    await db.setEventExtra(id, { ...(ticks || {}), ...person, ...extra, ...("label_id" in b ? { label_id: b.label_id } : {}), ...owner });
    // 选了 / 换了模板 → 最新动态
    if (ticks?.template_id && ticks.template_id !== old.template_id) await c.act("event_template", `${e.title} → ${templates.find((t: any) => t.id === ticks.template_id)?.name || ""}`, id);
    if (!old.series_id && newRule) later(syncQueue(await rep.startSeries(id, newRule, await c.tzOf(), me.id), c.siteUrl));
    else if (old.series_id && scope !== "one") {
      const res = await rep.applyToSeries({ old, now: await db.getEvent(id), scope, rule: newRule, tz: await c.tzOf(), who, userId: me.id });
      if (res.gone.length) later(deleteGoogleEvents(res.gone));
      if (res.sync.length) later(syncQueue(res.sync, c.siteUrl));
    }
    c.sync(id);
    return db.getEvent(id);
  }

  @Delete("events/:id")
  async remove(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    await c.needEvent(id, true);
    const mappings = await db.listEventGoogle(id);
    const gone: any = await db.getEvent(id);
    const ok = await db.deleteEvent(id, c.me.id); // 放进回收站（5 天内可以复原；照片 5 天后才删）
    if (ok) {
      // 重复活动：只删这个（以后不会补回来）/ 这个和以后的 / 全部
      const sc = c.url.searchParams.get("scope");
      const more = gone?.series_id ? await rep.deleteFromSeries(gone, sc === "following" || sc === "all" ? sc : "one", c.me.id, await c.tzOf()) : { gone: [], ids: [] };
      await c.act("event_deleted", gone?.title || null, id, c.calId || null, more.ids.length ? [id, ...more.ids] : null);
      later(deleteGoogleEvents([...(mappings as any), ...more.gone]));
    }
    return { ok };
  }

  // ---------- 照片 ----------
  /** 照片要属于你能看到的日历；还没放进活动的照片（例如 AI 助手对话上传的）：只有上传的人和管理员能碰 */
  private async photoFor(c: ApiContext, id: number, write: boolean) {
    const p = await db.getPhoto(id);
    if (!p) notFound();
    if (p.event_id) await c.needEvent(p.event_id, write);
    else if (p.author !== c.who && !c.calAdmin()) notFound();
    return p;
  }

  @Get("photos/:id/file")
  async photoFile(@Ctx() c: ApiContext, @Param("id") ids: string, @Res() res: ExRes) {
    const p = await this.photoFor(c, Number(ids), false);
    const data = await getPhotoData(p.blob_key);
    if (!data) notFound();
    res.set({ "Content-Type": p.mime, "Cache-Control": "private, max-age=86400" }).end(Buffer.from(data!));
  }

  @Get("photos/:id/comments")
  async photoComments(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    await this.photoFor(c, id, false);
    return db.listComments({ photo_id: id });
  }

  @Post("photos/:id/comments")
  async addPhotoComment(@Ctx() c: ApiContext, @Param("id") ids: string, @Body() b: any) {
    const id = Number(ids);
    const p = await this.photoFor(c, id, true);
    const cm = await db.addComment({ photo_id: id, author: c.who, body: b.body });
    c.sync(p.event_id);
    return cm;
  }

  @Delete("photos/:id")
  async deletePhoto(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    const p = await this.photoFor(c, id, true);
    const ok = await db.deletePhoto(id);
    later(deletePhotoData(p.blob_key));
    c.sync(p.event_id);
    return { ok };
  }

  // ---------- 附加文件：下载 / 删除 ----------
  @Get("files/:id")
  async file(@Ctx() c: ApiContext, @Param("id") ids: string, @Res() res: ExRes) {
    const f: any = await db.getFile(Number(ids));
    if (!f) notFound();
    await c.needEvent(f.event_id, false);
    const data = await getPhotoData(f.blob_key);
    if (!data) notFound();
    res.set({ "Content-Type": f.mime, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "Cache-Control": "private, max-age=3600" }).end(Buffer.from(data!));
  }

  @Delete("files/:id")
  async deleteFile(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    const f: any = await db.getFile(id);
    if (!f) notFound();
    await c.needEvent(f.event_id, true);
    const ok = await db.deleteFile(id);
    if (ok) later(deletePhotoData(f.blob_key));
    c.sync(f.event_id);
    return { ok };
  }

  // 活动的留言、照片的留言：要在你能编辑的日历里才能删；不属于任何活动的：只有写的人和管理员
  @Delete("comments/:id")
  async deleteComment(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    const cm: any = await db.getComment(id);
    if (!cm) notFound();
    const ph: any = !cm.event_id && cm.photo_id ? await db.getPhoto(cm.photo_id) : null;
    const evId = cm.event_id || ph?.event_id;
    if (evId) await c.needEvent(evId, true);
    else if (cm.author !== c.who && !c.calAdmin()) notFound();
    const ok = await db.deleteComment(id);
    if (cm) c.sync(cm.event_id);
    return { ok };
  }

  // ---------- 回收站：删除的活动留 5 天，可以复原 ----------
  @Get("trash")
  async trash(@Ctx() c: ApiContext) { return { days: db.TRASH_DAYS, items: await db.listTrash(c.calId) }; }

  @Post("trash/:id/restore")
  async restore(@Ctx() c: ApiContext, @Param("id") ids: string) {
    const id = Number(ids);
    c.mustEdit();
    const e: any = await db.getEvent(id);
    if (!e || e.calendar_id !== c.calId || !e.deleted_at) notFound();
    await db.restoreEvent(id);
    await c.act("event_restored", e.title, id);
    c.sync(id); // Google 上也救回来
    return { ok: true, items: await db.listTrash(c.calId) };
  }
}

