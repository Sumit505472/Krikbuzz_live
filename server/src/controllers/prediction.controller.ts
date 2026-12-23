import type { RequestHandler } from "express";
import {
  getCurrentPredictionOpportunity,
  getMyPredictionHistory,
  submitPrediction,
} from "../services/prediction.service.js";
import { AppError } from "../utils/AppError.js";
import {
  predictionParamsSchema,
  submitPredictionSchema,
} from "../validators/prediction.validator.js";

function parseMatchId(params: unknown): string {
  const parsed = predictionParamsSchema.safeParse(params);
  if (!parsed.success) throw new AppError("Invalid match ID", 400);
  return parsed.data.id;
}

export const createPredictionController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  const parsedBody = submitPredictionSchema.safeParse(request.body);
  if (!parsedBody.success) {
    throw new AppError("Invalid prediction request", 400, "INVALID_PREDICTION_REQUEST");
  }
  if (!request.user) throw new AppError("Authentication required", 401);

  const prediction = await submitPrediction(matchId, request.user.id, parsedBody.data);
  response.status(201).json({ prediction });
};

export const getCurrentPredictionController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  response.status(200).json(await getCurrentPredictionOpportunity(matchId));
};

export const getMyPredictionsController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const matchId = parseMatchId(request.params);
  if (!request.user) throw new AppError("Authentication required", 401);
  response.status(200).json(await getMyPredictionHistory(matchId, request.user.id));
};
