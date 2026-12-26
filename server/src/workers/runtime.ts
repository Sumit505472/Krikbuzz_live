import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, type Processor } from "bullmq";
import { env } from "../config/env.js";
import { disconnectDatabase } from "../config/prisma.js";
import { queuePrefix } from "../queue/aiQueue.js";
import { closePublisher } from "../realtime/publisher.js";

export function startWorker<Data>(
  name: string, processor: Processor<Data>, recover: () => Promise<number>,
  concurrency: number, perSecond: number,
) {
  // Passing options transfers ownership of both Redis connections to BullMQ.
  const worker = new Worker<Data>(name, processor, {
    prefix: queuePrefix,
    connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
    concurrency,
    limiter: { max: perSecond, duration: 1000 },
  });
  worker.on("failed", (job, error) => {
    console.warn(`[${name}] Job ${job?.id} attempt ${job?.attemptsMade} failed (${error.name})`);
  });
  worker.on("error", (error) => console.error(`[${name}] Worker error (${error.name})`));

  // No overlapping scans. A failed pass is retried even if no more balls arrive.
  let scanning: Promise<void> | undefined;
  function scan() {
    scanning ??= recover().then(() => undefined).catch((error: unknown) => {
      console.error(`[${name}] Outbox recovery failed`, error instanceof Error ? error.name : "UnknownError");
    }).finally(() => { scanning = undefined; });
    return scanning;
  }
  const ready = Promise.all([worker.waitUntilReady(), scan()]);
  const timer = setInterval(scan, 10_000);
  async function close() {
    clearInterval(timer);
    await scanning;
    await worker.close();
  }
  return { worker, ready, close };
}

export function runStandalone(
  url: string, start: () => { ready: Promise<unknown>; close(): Promise<void> },
  closeProducer: () => Promise<void>,
) {
  if (!process.argv[1] || pathToFileURL(resolve(process.argv[1])).href !== url) return;
  const runtime = start();
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    try {
      await runtime.close();
    } finally {
      await Promise.all([closeProducer(), closePublisher(), disconnectDatabase()]);
    }
  }
  const shutdown = () => void stop().catch((error) => {
    console.error("AI worker shutdown failed", error.name);
    process.exitCode = 1;
  });
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  void runtime.ready.then(() => console.log("AI worker ready")).catch((error) => {
    console.error("AI worker startup failed", error.name);
    process.exitCode = 1;
    shutdown();
  });
}
