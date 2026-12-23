import { prisma } from "../config/prisma.js";
import { publishChatMessage } from "../realtime/publisher.js";
import { AppError } from "../utils/AppError.js";
import type { ChatHistoryQuery } from "../validators/chat.validator.js";
import { moderateChatMessage } from "./moderation.service.js";

const publicFields = {
  id: true,
  matchId: true,
  text: true,
  createdAt: true,
  user: { select: { id: true, name: true } },
} as const;

export async function requireChatMatch(matchId: string) {
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new AppError("Match not found", 404);
}

export async function submitChatMessage(matchId: string, userId: string, text: string) {
  const decision = await moderateChatMessage(text);
  if (!decision.allowed) {
    throw new AppError("This message violates community guidelines.", 422, "MESSAGE_REJECTED");
  }

  const saved = await prisma.chatMessage.create({
    data: { matchId, userId, text },
    select: publicFields,
  });
  const message = {
    id: saved.id,
    user: saved.user,
    text: saved.text,
    createdAt: saved.createdAt.toISOString(),
  };
  await publishChatMessage({ type: "chat_message", matchId, message });
  return { ...message, matchId };
}

export async function getChatHistory(matchId: string, { before, limit }: ChatHistoryQuery) {
  await requireChatMatch(matchId);
  const cursor = before && await prisma.chatMessage.findUnique({
    where: { id: before, matchId },
    select: { id: true, createdAt: true },
  });
  if (before && !cursor) throw new AppError("Invalid chat cursor", 400, "INVALID_CHAT_CURSOR");

  // Apply the strict compound boundary before reversing the newest page for display.
  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      ...(cursor && {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: publicFields,
  });
  const hasMore = rows.length > limit;
  const messages = rows.slice(0, limit).reverse();
  return { messages, nextCursor: hasMore ? messages[0].id : null, hasMore };
}
