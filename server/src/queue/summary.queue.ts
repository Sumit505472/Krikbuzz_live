import { Queue } from "bullmq";
import { env } from "../config/env.js";
import { createCommentaryRedisClient } from "./commentary.queue.js";

export const AI_SUMMARY_QUEUE_NAME = "ai-match-summary";

export interface SummaryJobData {
  summaryId: string;
  outboxId: string;
  matchId: string;
  inningsId: string | null;
  type: "INNINGS_1" | "INNINGS_2" | "MATCH";
  asOfSequence: number;
}

const connection = createCommentaryRedisClient();

export const summaryQueue = new Queue<SummaryJobData>(AI_SUMMARY_QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: env.AI_SUMMARY_RETRY_ATTEMPTS,
    backoff: { type: "exponential", jitter: 0.2, delay: 1_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
  },
});

export async function closeSummaryQueue(): Promise<void> {
  await summaryQueue.close();
  await connection.quit();
}
