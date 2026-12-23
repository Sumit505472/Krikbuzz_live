import { z } from "zod";
import { predictionBucketLabels } from "../utils/predictionBucket.js";

const positiveSafeInteger = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const predictionParamsSchema = z.object({
  id: z.string().trim().min(1),
}).strict();

export const submitPredictionSchema = z.object({
  innings: positiveSafeInteger,
  over: positiveSafeInteger,
  bucket: z.enum(predictionBucketLabels),
}).strict();

export type SubmitPredictionInput = z.infer<typeof submitPredictionSchema>;
