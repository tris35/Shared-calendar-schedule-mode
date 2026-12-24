// 测试用：在测试程式里面开一个 NestJS 后端（跟正式的设定一样），回传网址
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.ts";
import { ErrorsFilter } from "./common/errors.filter.ts";
import { cors, jsonBody, plainJson } from "./common/http.ts";
export { settle } from "./lib/env.mts";

export async function startTestServer(port = 0) {
  process.env.TEST_MODE = "1";
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ["error", "warn"] });
  app.set("trust proxy", true);
  app.use(cors);
  app.use(jsonBody);
  app.use(plainJson);
  app.useGlobalFilters(new ErrorsFilter());
  await app.listen(port, "127.0.0.1");
  const addr: any = app.getHttpServer().address();
  return { app, base: `http://127.0.0.1:${addr.port}` };
}
