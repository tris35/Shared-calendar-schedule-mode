// 整个后端：每个功能一个控制器
import { Module } from "@nestjs/common";
import { PublicController } from "./api/public.controller.ts";
import { AccountController } from "./api/account.controller.ts";
import { EventsController } from "./api/events.controller.ts";
import { TeamController } from "./api/team.controller.ts";
import { GoogleController } from "./api/google.controller.ts";
import { AuthGuard } from "./common/context.ts";
import { SchedulerService } from "./scheduler.ts";

@Module({
  controllers: [PublicController, AccountController, EventsController, TeamController, GoogleController],
  providers: [AuthGuard, SchedulerService],
})
export class AppModule {}
