import { z } from "zod";

const chatText = z.string()
  .refine((text) => !/[\p{Cc}\p{Cs}]/u.test(text), "Invalid control character")
  .trim().min(1)
  .refine((text) => Array.from(text).length <= 500, "Message exceeds 500 characters");

// Keep the text seen by the moderator, database and fans identical. Preserve
// isolated '@' substitutions so the model can still recognize disguised abuse.
function maskPrivateData(text: string) {
  return text
    .replace(/[^\s@]+@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+/gu, "[email]")
    .replace(/\bBearer\s+\S+|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bAIza[\w-]{35}\b|\$2[aby]\$\d\d\$[./\w]{53}/giu, "[token]");
}

export const chatBodySchema = z.strictObject({ text: chatText.transform(maskPrivateData).pipe(chatText) });

export const chatHistorySchema = z.strictObject({
  limit: z.string().regex(/^(?:[1-9]\d?|100)$/).transform(Number).default(30),
  before: z.string().regex(/^[\w.-]{1,128}$/).optional(),
});

export type ChatHistoryQuery = z.infer<typeof chatHistorySchema>;

export const chatEventSchema = z.strictObject({
  type: z.literal("chat_message"),
  matchId: z.string().min(1),
  message: z.strictObject({
    id: z.string().min(1),
    user: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }),
    text: chatText,
    createdAt: z.iso.datetime(),
  }),
});

export type ChatEvent = z.infer<typeof chatEventSchema>;
