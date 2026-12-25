import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { reconnectDelay } from "../realtime/channels.js";

export const AI_COMMENTARY_QUEUE_NAME = "ai-commentary";

export interface AiCommentaryJobData {
  ballId: string;
  matchId: string;
  seq: number;
  outboxId: string;
}

export function createCommentaryRedisClient(): Redis {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy: reconnectDelay,
  });
}

const queueConnection = createCommentaryRedisClient();

export const commentaryQueue = new Queue<AiCommentaryJobData>(AI_COMMENTARY_QUEUE_NAME, {
  connection: queueConnection,
  defaultJobOptions: {
    attempts: env.AI_COMMENTARY_RETRY_ATTEMPTS,
    backoff: { type: "exponential", jitter: 0.2, delay: 1_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
  },
});

export async function closeCommentaryQueue(): Promise<void> {
  await commentaryQueue.close();
  await queueConnection.quit();
}
