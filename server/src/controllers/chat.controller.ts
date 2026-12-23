import type { RequestHandler } from "express";
import { getChatHistory, requireChatMatch, submitChatMessage } from "../services/chat.service.js";
import { AppError } from "../utils/AppError.js";
import { chatBodySchema, chatHistorySchema } from "../validators/chat.validator.js";
import { matchIdParamsSchema } from "../validators/match.validator.js";

function parseMatchId(params: unknown) {
  const parsed = matchIdParamsSchema.safeParse(params);
  if (!parsed.success) throw new AppError("Invalid match ID", 400);
  return parsed.data.id;
}

interface Submission {
  matchId: string;
  userId: string;
  text: string;
}

export const validateChatSubmission: RequestHandler = async (request, response, next) => {
  if (!request.user) throw new AppError("Authentication required", 401);
  const matchId = parseMatchId(request.params);
  const body = chatBodySchema.safeParse(request.body);
  if (!body.success) throw new AppError("Invalid chat message", 400, "INVALID_CHAT_MESSAGE");
  await requireChatMatch(matchId);
  response.locals.submission = { matchId, userId: request.user.id, text: body.data.text } satisfies Submission;
  next();
};

export const createChatController: RequestHandler = async (_request, response) => {
  const { matchId, userId, text }: Submission = response.locals.submission;
  const message = await submitChatMessage(matchId, userId, text);
  response.status(201).json({ message });
};

export const getChatController: RequestHandler = async (request, response) => {
  const matchId = parseMatchId(request.params);
  const query = chatHistorySchema.safeParse(request.query);
  if (!query.success) throw new AppError("Invalid chat history query", 400);
  response.status(200).json(await getChatHistory(matchId, query.data));
};
