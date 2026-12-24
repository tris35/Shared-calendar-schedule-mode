// 所有错误都变成 { error: "…" }，依使用者的语言翻译（跟原本的 Supabase 后端一样）
import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import type { Request as ExReq, Response as ExRes } from "express";
import { AuthError } from "../lib/auth.mts";
import { tr, langFrom } from "../lib/i18n.mts";
import { headRequest, HttpError } from "./http.ts";

@Catch()
export class ErrorsFilter implements ExceptionFilter {
  catch(err: any, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<ExReq>();
    const res = host.switchToHttp().getResponse<ExRes>();
    if (res.headersSent) return;
    const lang = (req as any).lang || langFrom(headRequest(req));
    let status: number, msg: string;
    if (err instanceof HttpError || err instanceof AuthError) { status = err.status; msg = err.message; }
    else if (err instanceof HttpException) { status = err.getStatus(); msg = status === 404 ? "找不到" : err.message; } // 没有这个网址
    else {
      console.error(err);
      // 公开链接和排程（照片、头像、订阅、cron）出错算服务器错误；App 的 API 一律 400
      status = /^\/api\/(p|av|cal|cron)\//.test(req.path) ? 500 : 400;
      msg = String(err?.message || err);
    }
    res.status(status).json({ error: tr(msg, lang) });
  }
}
