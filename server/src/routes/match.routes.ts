import { Router } from "express";
import { UserRole } from "../generated/prisma/enums.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { authorize } from "../middleware/role.middleware.js";
import {
  getCommentaryController,
  getMatchBallsController,
  getMatchController,
  getMatchScorecardController,
  getMatchAnalyticsController,
  listMatchesController,
  simulateMatchController,
  askMatchController,
  getMatchSummariesController,
  getInningsSummaryController,
} from "../controllers/match.controller.js";
import { predictionRouter } from "./prediction.routes.js";
import { chatRouter } from "./chat.routes.js";
import { getLeaderboardController, getMyLeaderboardController } from "../controllers/leaderboard.controller.js";

export const matchRouter = Router();

matchRouter.get("/", listMatchesController);
matchRouter.get("/:id/balls", getMatchBallsController);
matchRouter.get("/:id/commentary", getCommentaryController);
matchRouter.get("/:id/scorecard", getMatchScorecardController);
matchRouter.get("/:id/analytics", getMatchAnalyticsController);
matchRouter.use("/:id/predictions", predictionRouter);
matchRouter.use("/:id/chat", chatRouter);
matchRouter.get("/:id/leaderboard", getLeaderboardController);
matchRouter.get("/:id/leaderboard/me", authenticate, getMyLeaderboardController);
matchRouter.post(
  "/:id/simulate",
  authenticate,
  authorize(UserRole.ADMIN),
  simulateMatchController,
);
matchRouter.post("/:id/ai/ask", askMatchController);
matchRouter.post("/:id/ask", askMatchController);
matchRouter.get("/:id/summaries", getMatchSummariesController);
matchRouter.get("/:id/innings/:inningsId/summary", getInningsSummaryController);
matchRouter.get("/:id", getMatchController);
