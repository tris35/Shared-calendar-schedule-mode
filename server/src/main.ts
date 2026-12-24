// 共享日历后端（NestJS）
//   /api/*                App 的 API（网页呼叫）
//   /api/p/:id?s=签名      照片公开链接（Google 日历活动说明里用）
//   /api/av/:id?v=&s=签名  头像照片
//   /api/cron/:job        排程（要带 x-cron-key）
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.ts";
import { ErrorsFilter } from "./common/errors.filter.ts";
import { cors, jsonBody, plainJson } from "./common/http.ts";

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ["error", "warn", "log"] });
  app.set("trust proxy", true); // 在 Caddy 后面：网址用 https 和真正的网域
  app.use(cors);
  app.use(jsonBody);
  app.use(plainJson);
  app.useGlobalFilters(new ErrorsFilter());
  app.enableShutdownHooks();
  const port = Number(process.env.PORT || 8000);
  await app.listen(port, "0.0.0.0");
  console.log(`[服务器] 后端已启动，port ${port}`);
}
main();
