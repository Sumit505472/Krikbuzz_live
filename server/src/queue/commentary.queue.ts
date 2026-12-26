import { env } from "../config/env.js";
import { createProducer } from "./aiQueue.js";

export const AI_COMMENTARY_QUEUE_NAME = "ai-commentary";

export interface AiCommentaryJobData {
  ballId: string;
  matchId: string;
  seq: number;
  outboxId: string;
}

const producer = createProducer<AiCommentaryJobData>(
  AI_COMMENTARY_QUEUE_NAME, env.AI_COMMENTARY_RETRY_ATTEMPTS,
);
export const getCommentaryQueue = producer.get;
export const closeCommentaryQueue = producer.close;
