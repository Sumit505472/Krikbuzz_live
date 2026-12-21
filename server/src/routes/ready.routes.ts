import { Router } from "express";
import { checkDatabaseConnection } from "../config/prisma.js";
import { checkRedisConnection } from "../config/redis.js";
import { withTimeout } from "../utils/withTimeout.js";

const READINESS_CHECK_TIMEOUT_MS = 2_000;

export interface ReadinessChecks {
  checkDatabase: () => Promise<void>;
  checkRedis: () => Promise<void>;
}

const defaultChecks: ReadinessChecks = {
  checkDatabase: checkDatabaseConnection,
  checkRedis: checkRedisConnection,
};

export function createReadyRouter(
  checks: ReadinessChecks = defaultChecks,
): Router {
  const router = Router();

  router.get("/", async (_request, response) => {
    const [databaseResult, redisResult] = await Promise.allSettled([
      withTimeout(
        checks.checkDatabase(),
        READINESS_CHECK_TIMEOUT_MS,
        "Database readiness check timed out",
      ),
      withTimeout(
        checks.checkRedis(),
        READINESS_CHECK_TIMEOUT_MS,
        "Redis readiness check timed out",
      ),
    ]);
    const database =
      databaseResult.status === "fulfilled" ? "connected" : "disconnected";
    const redis =
      redisResult.status === "fulfilled" ? "connected" : "disconnected";
    const isReady = database === "connected" && redis === "connected";

    response.status(isReady ? 200 : 503).json({
      status: isReady ? "ready" : "not_ready",
      database,
      redis,
    });
  });

  return router;
}
