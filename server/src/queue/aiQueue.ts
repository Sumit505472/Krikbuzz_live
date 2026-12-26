import { Queue, type Job } from "bullmq";
import { env } from "../config/env.js";
import type { CommentaryOutboxStatus } from "../generated/prisma/enums.js";

// The outbox primary key survives every retry and simulator restart.
export function aiJobId(kind: "commentary" | "summary", outboxId: string): string {
  if (!outboxId) throw new Error("An outbox ID is required");
  return `${kind}-${Buffer.from(outboxId).toString("base64url")}`;
}

// Preserve development keys. Never consume development jobs from a production worker.
export const queuePrefix = env.NODE_ENV === "production" ? `production:${env.REDIS_CHANNEL_PREFIX}`
  : env.NODE_ENV === "test" ? env.REDIS_CHANNEL_PREFIX : "bull";

export const outboxStart = env.NODE_ENV === "production" ? new Date(env.AI_OUTBOX_START_AT!) : undefined;

export function createProducer<Data>(name: string, attempts: number) {
  let queue: Queue<Data> | undefined;
  return {
    get() {
      // Importing scoring code alone must not open Redis connections.
      if (!queue) {
        queue = new Queue<Data>(name, {
          prefix: queuePrefix,
          connection: { url: env.REDIS_URL, maxRetriesPerRequest: 1, commandTimeout: 3000 },
          defaultJobOptions: {
            attempts,
            backoff: { type: "exponential", jitter: 0.2, delay: 1_000 },
            removeOnComplete: { age: 86400, count: 1_000 },
            removeOnFail: { age: 604800, count: 5_000 },
          },
        });
        queue.on("error", (error) => console.error(`[${name}] Producer error (${error.name})`));
      }
      return queue;
    },
    async close() {
      const owned = queue;
      queue = undefined;
      await owned?.close();
    },
  };
}

// A retained Redis job can outlive an interrupted database acknowledgement.
// Active, waiting, delayed and stalled jobs belong to BullMQ's own retry loop.
export async function reuseJob(job: Job | undefined, stillOutstanding: () => Promise<boolean>): Promise<boolean> {
  if (!job) return false;
  const state = await job.getState();
  // A worker may have committed after the scanner read its batch. Only resume
  // a finished Redis job if the database still has the same unfinished claim.
  if ((state === "failed" || state === "completed") && await stillOutstanding()) {
    await job.retry(state);
  }
  return state !== "unknown";
}

export function dispatchFilter(recover: boolean) {
  const statuses: CommentaryOutboxStatus[] = recover ? ["PENDING", "QUEUED", "PROCESSING"] : ["PENDING"];
  return {
    ...(outboxStart && { createdAt: { gte: outboxStart } }),
    availableAt: { lte: new Date() },
    status: { in: statuses },
  };
}

// A queued row is periodically checked for a lost Redis job. Checking the
// oldest availableAt first keeps a long queue from starving newer rows.
export const nextCheck = () => new Date(Date.now() + 30_000);
