import type { RequestHandler } from "express";
import {
  getDeliveryReplay,
  getMatchSnapshot,
  listMatches,
  simulateMatchDelivery,
} from "../services/match.service.js";
import { getCurrentScorecard } from "../services/scorecard.service.js";
import { AppError } from "../utils/AppError.js";
import {
  matchIdParamsSchema,
  replayQuerySchema,
  simulateBodySchema,
} from "../validators/match.validator.js";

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

export const getMatchScorecardController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  response.status(200).json(await getCurrentScorecard(matchId));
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
