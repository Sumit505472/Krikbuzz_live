import type { RequestHandler } from "express";
import {
  getCommentaryPage,
  getDeliveryReplay,
  getMatchSnapshot,
  listMatches,
  simulateMatchDelivery,
} from "../services/match.service.js";
import { getCurrentScorecard } from "../services/scorecard.service.js";
import { getMatchAnalytics } from "../services/analytics.service.js";
import { AppError } from "../utils/AppError.js";
import {
  commentaryQuerySchema,
  matchIdParamsSchema,
  replayQuerySchema,
  simulateBodySchema,
} from "../validators/match.validator.js";
import { matchAssistantBodySchema } from "../validators/matchAssistant.validator.js";
import { askMatchAssistant, consumeAssistantAttempt } from "../services/matchAssistant.service.js";
import { prisma } from "../config/prisma.js";

function parseMatchId(params: unknown): string {
  const parsed = matchIdParamsSchema.safeParse(params);
  if (!parsed.success) {
    throw new AppError("Invalid match ID", 400);
  }
  return parsed.data.id;
}

export const listMatchesController: RequestHandler = async (
  _request,
  response,
): Promise<void> => {
  response.status(200).json(await listMatches());
};

export const getMatchController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  response.status(200).json(await getMatchSnapshot(matchId));
};

export const getMatchBallsController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  const query = replayQuerySchema.safeParse(request.query);
  if (!query.success) {
    throw new AppError("Invalid replay query", 400);
  }

  response
    .status(200)
    .json(await getDeliveryReplay(matchId, query.data.since ?? 0));
};

export const getCommentaryController: RequestHandler = async (request, response) => {
  const matchId = parseMatchId(request.params);
  const query = commentaryQuerySchema.safeParse(request.query);
  if (!query.success) throw new AppError("Invalid commentary query", 400);
  response.json(await getCommentaryPage(matchId, query.data.runId, query.data.before));
};

export const getMatchScorecardController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  response.status(200).json(await getCurrentScorecard(matchId, undefined, request.query.includeWickets === "true"));
};

export const getMatchAnalyticsController: RequestHandler = async (request, response) => {
  const matchId = parseMatchId(request.params);
  if (Object.keys(request.query).length > 0) throw new AppError("Invalid analytics query", 400);
  response.status(200).json(await getMatchAnalytics(matchId));
};

export const simulateMatchController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  const body = simulateBodySchema.safeParse(request.body ?? {});
  if (!body.success) {
    throw new AppError("Invalid request body", 400);
  }

  response.status(200).json(await simulateMatchDelivery(matchId));
};

export const askMatchController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  const body = matchAssistantBodySchema.safeParse(request.body);
  if (!body.success) {
    throw new AppError("Invalid question", 400);
  }

  const identity = request.user?.id ?? request.ip ?? "anonymous";
  const limit = await consumeAssistantAttempt(identity);
  response.set("RateLimit-Remaining", String(limit.remaining));
  if (!limit.allowed) {
    response.set("Retry-After", String(Math.ceil(limit.retryMs / 1000)));
    throw new AppError("Too many match assistant questions. Please try again later.", 429, "AI_ASK_RATE_LIMITED");
  }

  const result = await askMatchAssistant(matchId, body.data.question);
  response.status(200).json(request.route.path === "/:id/ask" ? { answer: result.answer } : result);
};

export const getMatchSummariesController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  const runId = request.query.runId;
  if (runId !== undefined && (typeof runId !== "string" || !runId.trim())) {
    throw new AppError("Invalid summary run", 400);
  }
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new AppError("Match not found", 404);
  const summaries = await prisma.matchSummary.findMany({
    where: { matchId, ...(runId && { innings: { matchRunId: runId } }) },
    include: { innings: { select: { matchRunId: true, matchRun: { select: { runNumber: true } } } } },
    orderBy: [{ asOfSequence: "asc" }, { type: "asc" }],
  });
  // Legacy finals have no inningsId. They share the second innings' closing delivery.
  const runs = new Map(summaries.filter(row => row.innings).map(row => [row.asOfSequence, row.innings]));
  response.status(200).json({
    matchId,
    summaries: summaries.map((summary) => ({
      id: summary.id,
      matchRunId: runs.get(summary.asOfSequence)?.matchRunId ?? null,
      runNumber: runs.get(summary.asOfSequence)?.matchRun.runNumber ?? null,
      matchId: summary.matchId,
      inningsId: summary.type === "MATCH" ? null : summary.inningsId,
      type: summary.type,
      status: summary.status,
      source: summary.source,
      headline: summary.headline,
      overview: summary.overview,
      keyHighlights: summary.keyHighlights,
      turningPoints: summary.turningPoints,
      conclusion: summary.conclusion,
      statistics: summary.statistics,
      model: summary.model,
      asOfSequence: summary.asOfSequence,
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt,
    })),
  });
};

export const getInningsSummaryController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId({ id: request.params.id });
  const inningsId = typeof request.params.inningsId === "string" ? request.params.inningsId.trim() : "";
  if (!inningsId) throw new AppError("Invalid innings ID", 400);
  const summary = await prisma.matchSummary.findFirst({
    where: { matchId, inningsId, type: { not: "MATCH" } },
  });
  if (!summary) throw new AppError("Innings summary not found", 404);
  response.status(200).json({
    id: summary.id,
    matchId: summary.matchId,
    inningsId: summary.inningsId,
    type: summary.type,
    status: summary.status,
    source: summary.source,
    headline: summary.headline,
    overview: summary.overview,
    keyHighlights: summary.keyHighlights,
    turningPoints: summary.turningPoints,
    conclusion: summary.conclusion,
    statistics: summary.statistics,
    model: summary.model,
    asOfSequence: summary.asOfSequence,
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
  });
};
