import { Router } from "express";
import {
  createPredictionController,
  getCurrentPredictionController,
  getMyPredictionsController,
} from "../controllers/prediction.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

export const predictionRouter = Router({ mergeParams: true });

predictionRouter.post("/", authenticate, createPredictionController);
predictionRouter.get("/current", getCurrentPredictionController);
predictionRouter.get("/me", authenticate, getMyPredictionsController);
