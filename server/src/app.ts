import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { errorMiddleware } from "./middleware/error.middleware.js";
import { notFoundMiddleware } from "./middleware/notFound.middleware.js";
import { authRouter } from "./routes/auth.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { matchRouter } from "./routes/match.routes.js";
import {
  createReadyRouter,
  type ReadinessChecks,
} from "./routes/ready.routes.js";

export function createApp(readinessChecks?: ReadinessChecks) {
  const app = express();

  // Only the private Nginx address may supply a forwarded client identity.
  if (env.TRUST_PROXY_IP) app.set("trust proxy", env.TRUST_PROXY_IP);
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_URL, exposedHeaders: ["Retry-After", "RateLimit-Remaining"] }));
  app.use(express.json({ limit: "10kb" }));
  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchRouter);
  app.use("/api/health", healthRouter);
  app.use("/api/ready", createReadyRouter(readinessChecks));
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

const app = createApp();

export default app;
