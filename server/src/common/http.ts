// HTTP 小工具：错误、POST 回 200、Express ↔ 网页标准 Request / Response 互转、读取 JSON
import { Readable } from "node:stream";
import { applyDecorators, HttpCode, Post as NestPost } from "@nestjs/common";
import type { Request as ExReq, Response as ExRes, NextFunction } from "express";

/** 有状态码的错误（403、404、409…）；其他 Error 一律回 400 */
export class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}
export const notFound = (): never => { throw new HttpError(404, "找不到"); };

/** POST 一律回 200（NestJS 默认是 201） */
export const Post = (path?: string | string[]) => applyDecorators(NestPost(path), HttpCode(200));

/** 这个请求的完整网址（在 Caddy 后面也正确：Express 已设定 trust proxy） */
export const fullUrl = (req: ExReq) => new URL(req.originalUrl, `${req.protocol}://${req.get("host") || "localhost"}`);

/** 网页标准 Request（只有标头，没有内容），给 lib 里的函数用 */
export function headRequest(req: ExReq): Request {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : String(v));
  return new Request(fullUrl(req), { method: "GET", headers: h });
}

/** 读上传的表单（照片、文件）：multipart 不经过 JSON 解析，直接交给网页标准的 formData() */
export async function readForm(req: ExReq): Promise<FormData> {
  const bad = () => new Error("Body can not be decoded as form data");
  const ct = String(req.headers["content-type"] || "");
  if (!ct.startsWith("multipart/form-data") && !ct.startsWith("application/x-www-form-urlencoded")) throw bad();
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : String(v));
  const web = new Request(fullUrl(req), { method: req.method, headers: h, body: Readable.toWeb(req) as any, duplex: "half" } as any);
  try { return await web.formData(); } catch { throw bad(); }
}

/** 把网页标准的 Response（照片、CSV、转址）送回给 Express */
export async function sendWeb(res: ExRes, r: Response) {
  res.status(r.status);
  r.headers.forEach((v, k) => res.setHeader(k, v));
  res.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
}

/** 读 JSON 内容：不看 Content-Type（sendBeacon 送来的是 text/plain），读不懂就当作 {} */
export function jsonBody(req: ExReq, _res: ExRes, next: NextFunction) {
  const ct = String(req.headers["content-type"] || "");
  if (req.method === "GET" || req.method === "HEAD" || ct.startsWith("multipart/") || ct.startsWith("application/x-www-form-urlencoded")) { (req as any).body = {}; return next(); }
  const chunks: Buffer[] = [];
  let size = 0;
  req.on("data", (c: Buffer) => { size += c.length; if (size <= 60 * 1024 * 1024) chunks.push(c); });
  req.on("end", () => {
    try { (req as any).body = JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {}; } catch { (req as any).body = {}; }
    if (typeof (req as any).body !== "object") (req as any).body = {};
    next();
  });
  req.on("error", next);
}

/** CORS：登录用 Authorization 标头（不用 cookie），所以可以开放给所有网址 */
export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, x-lang, x-cal, apikey, x-client-info",
  "Access-Control-Max-Age": "86400",
};
export function cors(req: ExReq, res: ExRes, next: NextFunction) {
  for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  next();
}

/** 纯文字回应（照片链接无效、排程密钥不对等） */
export const sendText = (res: ExRes, status: number, text: string) => res.status(status).setHeader("Content-Type", "text/plain;charset=UTF-8").end(text);

/** JSON 回应：Content-Type 一律是 application/json */
export function plainJson(_req: ExReq, res: ExRes, next: NextFunction) {
  res.json = (body?: any) => {
    if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
    return res;
  };
  next();
}
