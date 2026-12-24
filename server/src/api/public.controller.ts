// 不用登录的：健康检查、照片 / 头像公开链接、订阅链接、排程、注册登录、Google 回调
import crypto from "node:crypto";
import { Body, Controller, Get, Param, Req, Res } from "@nestjs/common";
import type { Request as ExReq, Response as ExRes } from "express";
import { getPhotoData } from "../lib/photos.mts";
import * as db from "../lib/db.mts";
import { getSettings, verifyPhotoSignature, verifyAvatarSignature } from "../lib/settings.mts";
import { handleCallback, ensureWatch, pullFromGoogle, pushTarget, syncEvent, mainUrl } from "../lib/gcal.mts";
import { signup, login, forgotPassword, resetPassword, currentUser } from "../lib/auth.mts";
import { tr, normLang } from "../lib/i18n.mts";
import { later, settle } from "../lib/env.mts";
import { baseInfo } from "../common/context.ts";
import { headRequest, Post, sendWeb } from "../common/http.ts";
import { audit, googlePull, weeklyBackup } from "../jobs.ts";

@Controller()
export class PublicController {
  @Get()
  health() { return { ok: true, app: "shared-calendar" }; }

  // 公开照片链接（放进 Google 日历的活动说明里）：只有带正确签名的链接能看到那一张照片
  @Get("api/p/:id")
  async photo(@Param("id") idParam: string, @Req() req: ExReq, @Res() res: ExRes) {
    const id = Number(idParam);
    const sig = String(req.query.s || "");
    if (!id || !(await verifyPhotoSignature(id, sig))) return res.status(403).send("链接无效");
    const p = await db.getPhoto(id);
    if (!p) return res.status(404).send("照片已删除");
    const data = await getPhotoData(p.blob_key);
    if (!data) return res.status(404).send("照片已删除");
    res.set({ "Content-Type": p.mime, "Cache-Control": "private, max-age=3600" }).end(Buffer.from(data));
  }

  // 头像照片公开链接：网址带版本号，换照片 = 新网址，所以可以缓存很久
  @Get("api/av/:id")
  async avatar(@Param("id") idParam: string, @Req() req: ExReq, @Res() res: ExRes) {
    const id = Number(idParam);
    const sig = String(req.query.s || "");
    if (!id || !(await verifyAvatarSignature(id, sig))) return res.status(403).send("链接无效");
    const a: any = await db.getAvatar(id);
    if (!a) return res.status(404).send("没有头像");
    res.set({ "Content-Type": a.mime, "Cache-Control": "public, max-age=31536000, immutable" }).end(Buffer.from(a.data));
  }

  // 旧的订阅链接：已停用（每个帐号有自己的日历，旧链接会看到别人的日历）
  @Get("api/cal/:file")
  feed(@Res() res: ExRes) {
    res.status(410).type("text/plain").send("This subscription link is no longer available. Use Google Calendar sync instead.");
  }

  // 排程（资料库或服务器自己的定时器呼叫），要带正确的 x-cron-key
  @Post("api/cron/:job")
  async cron(@Param("job") job: string, @Req() req: ExReq, @Res() res: ExRes) {
    const got = String(req.headers["x-cron-key"] || "");
    const { cronKey } = await getSettings();
    if (!(got.length === cronKey.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(cronKey)))) return res.status(403).send("forbidden");
    if (job === "google-pull") return res.json(await googlePull());
    if (job === "backup") return res.json(await weeklyBackup());
    if (job.startsWith("audit-")) return res.json(await audit(Number(job.slice(6))));
    if (job === "warm") return res.json({ ok: true });
    res.status(404).send("not found");
  }

  // ---------- 注册、登录、忘记密码 ----------
  @Post("api/auth/signup")
  signup(@Body() b: any) { return signup(b); }

  @Post("api/auth/login")
  login(@Body() b: any, @Req() req: ExReq) {
    const ip = String(req.headers["cf-connecting-ip"] || req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return login(b, ip);
  }

  @Post("api/auth/forgot")
  forgot(@Body() b: any, @Req() req: ExReq) { return forgotPassword(b, baseInfo(req).lang); }

  @Post("api/auth/reset")
  reset(@Body() b: any) { return resetPassword(b); }

  // 注册到一半关掉网页：浏览器关闭时用 sendBeacon 送来（不能带标头，所以登录凭证放在内容里）
  @Post("api/auth/cancel")
  async cancel(@Body() b: any, @Req() req: ExReq) {
    const tok = String(b.token || "");
    const hr = headRequest(req);
    const u: any = await currentUser(new Request(hr.url, { headers: { authorization: `Bearer ${tok}` } }), new URL(hr.url)).catch(() => null);
    return { ok: !!u && !u.onboarded && (await db.cancelSignup(u.id)) };
  }

  // ---------- Google ----------
  // Google 推送通知：Google 日历有变更 → 马上读回 App
  @Post("api/google/push")
  async push(@Req() req: ExReq, @Res() res: ExRes) {
    const { siteUrl } = baseInfo(req);
    const userId = await pushTarget(headRequest(req));
    if (userId) later(pullFromGoogle(userId, siteUrl, { minSeconds: 0 }));
    res.status(204).end();
  }

  // Google 授权完成后跳回这里（浏览器直接打开；用签名的 state 验证是谁）
  @Get("api/google/callback")
  async callback(@Req() req: ExReq, @Res() res: ExRes) {
    const { url, siteUrl } = baseInfo(req);
    try {
      const link = await handleCallback(url);
      later((async () => {
        await ensureWatch(link.user_id, siteUrl).catch((e) => console.error(e));
        const l2: any = await db.getGoogleLink(link.user_id);
        for (const e of await db.listEvents({ from: new Date(Date.now() - 60 * 86400000).toISOString(), calendarId: l2?.app_calendar_id ?? -1 })) await syncEvent(e.id, siteUrl, link.user_id);
      })());
      return sendWeb(res, Response.redirect(`${mainUrl(siteUrl)}/?google=ok&email=${encodeURIComponent(link.gmail)}&cal=${(await db.getGoogleLink(link.user_id))?.app_calendar_id ?? ""}#settings`, 302));
    } catch (err: any) {
      // 用连接者自己的语言显示错误
      const uid = Number((url.searchParams.get("state") || "").split(".")[1]);
      const u = uid ? await db.getUser(uid).catch(() => null) : null;
      const msg = tr(String(err?.message || err), normLang(u?.lang));
      return sendWeb(res, Response.redirect(`${mainUrl(siteUrl)}/?google_error=${encodeURIComponent(msg)}#settings`, 302));
    }
  }

  // 测试用：等背景工作（Google 同步等）做完。只有 TEST_MODE=1 才开
  @Post("__test/flush")
  async flush(@Res() res: ExRes) {
    if (process.env.TEST_MODE !== "1") return res.status(404).json({ error: "找不到" });
    await settle();
    res.json({ ok: true });
  }
}
