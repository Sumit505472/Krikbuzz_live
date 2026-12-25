import { z } from "zod";

export const matchAssistantBodySchema = z.strictObject({
  question: z.string().trim().min(1).max(500),
});
