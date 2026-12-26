import { env } from "../config/env.js";
import { createProducer } from "./aiQueue.js";

export const AI_SUMMARY_QUEUE_NAME = "ai-match-summary";

export interface SummaryJobData {
  summaryId: string;
  outboxId: string;
  matchId: string;
  inningsId: string | null;
  type: "INNINGS_1" | "INNINGS_2" | "MATCH";
  asOfSequence: number;
}

const producer = createProducer<SummaryJobData>(
  AI_SUMMARY_QUEUE_NAME, env.AI_SUMMARY_RETRY_ATTEMPTS,
);
export const getSummaryQueue = producer.get;
export const closeSummaryQueue = producer.close;
