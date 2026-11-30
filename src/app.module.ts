import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "./auth/auth.module";
import { AUTH_REQUESTS_PER_MINUTE } from "./auth/login-code.constants";
import { AuthController } from "./controllers/auth.controller";
import { CrisisTeamController } from "./controllers/crisis-team.controller";
import { InfoController } from "./controllers/info.controller";
import { PhysicalRewardController } from "./controllers/physical-reward.controller";
import { QuizResultController } from "./controllers/quiz-result.controller";
import { QuizController } from "./controllers/quiz.controller";
import { StatusController } from "./controllers/status.controller";
import { UserController } from "./controllers/user.controller";
import { WorldBonusController } from "./controllers/world-bonus.controller";
import { WorldController } from "./controllers/world.controller";
import { InfrastructureModule } from "./infrastructure/infrastructure.module";
import { ServicesModule } from "./services/services.module";

@Module({
  imports: [
    InfrastructureModule,
    AuthModule,
    ServicesModule,
    // Per-IP request limits, applied to the routes that use ThrottlerGuard
    // (the auth routes). The counters are kept in memory, per backend pod.
    ThrottlerModule.forRoot({
      throttlers: [
        { name: "default", ttl: 60 * 1000, limit: AUTH_REQUESTS_PER_MINUTE },
      ],
      // Behind the Rahti router, req.ip is the client address because
      // main.ts trusts one proxy hop. X-Forwarded-For is not used directly,
      // since a client could put any address in it.
      getTracker: (req) => req.ip ?? "unknown",
      errorMessage: "Too many requests, please try again later.",
      // The API tests send many requests from one address. They switch the
      // limits back on only for the test that checks them.
      skipIf: () =>
        process.env.NODE_ENV === "test" &&
        process.env.THROTTLE_IN_TESTS !== "true",
    }),
  ],
  controllers: [
    StatusController,
    AuthController,
    CrisisTeamController,
    InfoController,
    PhysicalRewardController,
    QuizController,
    QuizResultController,
    UserController,
    WorldBonusController,
    WorldController,
  ],
})
export class AppModule {}
