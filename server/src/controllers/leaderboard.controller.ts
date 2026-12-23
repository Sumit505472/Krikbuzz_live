import type { RequestHandler } from "express";
import { getMyLeaderboard, streamLeaderboard } from "../services/leaderboard.service.js";
import { AppError } from "../utils/AppError.js";
import { matchIdParamsSchema } from "../validators/match.validator.js";

function parseMatchId(params: unknown): string {
  const parsed = matchIdParamsSchema.safeParse(params);
  if (!parsed.success) throw new AppError("Invalid match ID", 400);
  return parsed.data.id;
}

export const getLeaderboardController: RequestHandler = async (request, response) => {
  const matchId = parseMatchId(request.params);
  response.type("json");
  try {
    await streamLeaderboard(matchId, async (matchRunId, entries) => {
      const prefix = response.headersSent
        ? (entries.length ? "," : "")
        : `{"matchId":${JSON.stringify(matchId)},"matchRunId":${JSON.stringify(matchRunId)},"leaderboard":[`;
      const chunk = prefix + entries.map((entry) => JSON.stringify(entry)).join(",");
      if (!chunk) return;
      await new Promise<void>((resolve, reject) => {
        response.write(chunk, (error) => error ? reject(error) : resolve());
      });
    });
    response.end("]}");
  } catch (error) {
    if (!response.headersSent) throw error;
    // A partial JSON document cannot be replaced with a success or error body.
    console.error("[LEADERBOARD] Standings stream interrupted");
    response.destroy();
  }
};

export const getMyLeaderboardController: RequestHandler = async (request, response) => {
  if (!request.user) throw new AppError("Authentication required", 401);
  response.json(await getMyLeaderboard(parseMatchId(request.params), request.user.id));
};
