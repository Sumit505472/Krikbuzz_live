import { createServer } from "node:http";
import app from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/prisma.js";
import { env } from "./config/env.js";
import { connectRedis, disconnectRedis } from "./config/redis.js";
import { closePublisher } from "./realtime/publisher.js";
import { closeSummaryQueue } from "./queue/summary.queue.js";
import { closeCommentaryQueue } from "./queue/commentary.queue.js";
import { withTimeout } from "./utils/withTimeout.js";
import { attachWebSocketHub, type WebSocketHub } from "./websocket/hub.js";

if (env.NODE_ENV === "production" && (!env.GEMINI_API_KEY || !env.GEMINI_MODEL)) {
  throw new Error("Production moderation requires Gemini configuration");
}

const server = createServer(app);
const SHUTDOWN_TIMEOUT_MS = 15_000;

let isShuttingDown = false;
let startupPromise: Promise<void> | undefined;
let hub: WebSocketHub | undefined;

const getErrorName = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";

const listen = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const handleError = (error: Error) => {
      server.off("error", handleError);
      reject(error);
    };

    server.once("error", handleError);
    server.listen(env.PORT, () => {
      server.off("error", handleError);
      console.log(`Krikbuzz Live API listening on port ${env.PORT}`);
      resolve();
    });
  });

async function startServer(): Promise<void> {
  await withTimeout(
    connectDatabase(),
    10_000,
    "PostgreSQL connection timed out during startup",
  );

  if (isShuttingDown) {
    return;
  }

  await connectRedis();

  if (isShuttingDown) {
    return;
  }

  hub = await attachWebSocketHub(server);
  if (!isShuttingDown) await listen();
}

const closeHttpServer = (): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`${signal} received; shutting down`);

  const forceExitTimer = setTimeout(() => {
    console.error("Shutdown timed out; forcing process exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref();

  try {
    await startupPromise?.catch(() => undefined);

    // HTTP close can wait for upgraded sockets. Start both drains together.
    const shutdowns = await Promise.allSettled([
      hub?.close(),
      server.listening ? closeHttpServer() : undefined,
    ]);
    for (const result of shutdowns) {
      if (result.status === "rejected") {
        console.error(`Server shutdown failed (${getErrorName(result.reason)})`);
        process.exitCode = 1;
      }
    }

    try {
      await disconnectDatabase();
    } catch (error) {
      console.error(`PostgreSQL shutdown failed (${getErrorName(error)})`);
      process.exitCode = 1;
    }

    try {
      await Promise.all([closePublisher(), disconnectRedis(), closeSummaryQueue(), closeCommentaryQueue()]);
    } catch (error) {
      console.error(`Redis shutdown failed (${getErrorName(error)})`);
      process.exitCode = 1;
    }

    if (process.exitCode !== 1) {
      console.log("Server dependencies disconnected");
    }
  } catch (error) {
    console.error(`Startup cleanup failed (${getErrorName(error)})`);
    process.exitCode = 1;
  } finally {
    clearTimeout(forceExitTimer);
  }
}

process.on("SIGINT", (signal) => {
  void shutdown(signal);
});
process.on("SIGTERM", (signal) => {
  void shutdown(signal);
});

startupPromise = startServer();
void startupPromise.catch((error: unknown) => {
  console.error(`Server startup failed (${getErrorName(error)})`);
  process.exitCode = 1;
  void shutdown("Startup failure");
});
