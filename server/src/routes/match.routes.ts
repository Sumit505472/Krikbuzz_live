import { Router } from "express";
import { UserRole } from "../generated/prisma/enums.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/role.middleware.js";
import {
  getMatchBallsController,
  getMatchController,
  getMatchScorecardController,
  listMatchesController,
  simulateMatchController,
} from "../controllers/match.controller.js";
import { predictionRouter } from "./prediction.routes.js";

export const matchRouter = Router();

matchRouter.get("/", listMatchesController);
matchRouter.get("/:id/balls", getMatchBallsController);
matchRouter.get("/:id/scorecard", getMatchScorecardController);
matchRouter.use("/:id/predictions", predictionRouter);
matchRouter.post(
  "/:id/simulate",
  authenticate,
  authorize(UserRole.ADMIN),
  simulateMatchController,
);
matchRouter.get("/:id", getMatchController);
