import { z } from "zod";

export const matchIdParamsSchema = z
  .object({
    id: z.string().trim().min(1),
  })
  .strict();

const nonNegativeSafeIntegerSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);

export const replayQuerySchema = z
  .object({
    since: z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(nonNegativeSafeIntegerSchema)
      .optional(),
  })
  .strict();

export const commentaryQuerySchema = z.strictObject({
  runId: z.string().trim().min(1),
  before: z.string().regex(/^\d+$/).transform(Number).pipe(z.int32().positive()),
});

export const simulateBodySchema = z.object({}).strict();

export type MatchIdParams = z.infer<typeof matchIdParamsSchema>;
export type ReplayQuery = z.infer<typeof replayQuerySchema>;
