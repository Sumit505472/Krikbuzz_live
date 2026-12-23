import { prisma } from "../config/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import { AppError } from "../utils/AppError.js";

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  adjacentPredictions: number;
  totalPredictions: number;
  accuracy: number;
}

export interface LeaderboardUpdate {
  type: "leaderboard_update";
  matchId: string;
  matchRunId: string;
  throughSeq: number;
  leaderboard: LeaderboardEntry[];
}

export const LIVE_LEADERBOARD_SIZE = 20;

async function currentRun(transaction: Prisma.TransactionClient, matchId: string) {
  const match = await transaction.match.findUnique({
    where: { id: matchId },
    select: { matchRuns: { orderBy: { runNumber: "desc" }, take: 1, select: { id: true } } },
  });
  if (!match) throw new AppError("Match not found", 404);
  return match.matchRuns[0]?.id ?? null;
}

function standings(matchRunId: string, throughSeq?: number) {
  // A delayed post-commit read must exclude overs settled by a later ball.
  const boundary = throughSeq === undefined ? Prisma.empty : Prisma.sql`
    AND NOT EXISTS (
      SELECT 1 FROM "Ball" b WHERE b."overId" = o.id AND b.seq > ${throughSeq}
    )`;
  return Prisma.sql`
    WITH totals AS (
      SELECT p."userId",
        SUM(p.points) FILTER (WHERE p."scoredAt" IS NOT NULL)::int AS "totalPoints",
        COUNT(p.points) FILTER (WHERE p."scoredAt" IS NOT NULL)::int AS "totalPredictions",
        COUNT(*) FILTER (WHERE p."scoredAt" IS NOT NULL AND p.points = 10)::int AS "correctPredictions",
        COUNT(*) FILTER (WHERE p."scoredAt" IS NOT NULL AND p.points = 3)::int AS "adjacentPredictions",
        COUNT(*) FILTER (WHERE p."scoredAt" IS NULL)::int AS "pendingPredictions",
        COUNT(*) FILTER (WHERE p."scoredAt" IS NOT NULL AND p.points IS NULL)::int AS "voidPredictions"
      FROM "Innings" i
      JOIN "Over" o ON o."inningsId" = i.id
      JOIN "Prediction" p ON p."overId" = o.id
      WHERE i."matchRunId" = ${matchRunId} ${boundary}
      GROUP BY p."userId"
    ), ranked AS (
      SELECT totals.*,
        CASE WHEN "totalPredictions" > 0 THEN ROW_NUMBER() OVER (
          ORDER BY "totalPoints" DESC NULLS LAST, "correctPredictions" DESC, "userId" COLLATE "C"
        )::int END AS rank,
        COALESCE(ROUND(100.0 * "correctPredictions" / NULLIF("totalPredictions", 0), 2), 0)::float8 AS accuracy
      FROM totals
    )`;
}

function publicStandings(matchRunId: string, throughSeq?: number) {
  return Prisma.sql`
    ${standings(matchRunId, throughSeq)}
    SELECT r.rank, r."userId", u.name, r."totalPoints", r."correctPredictions",
           r."adjacentPredictions", r."totalPredictions", r.accuracy
    FROM ranked r JOIN "User" u ON u.id = r."userId"
    WHERE r.rank IS NOT NULL ORDER BY r.rank
  `;
}

// Stream one consistently ranked snapshot without materializing all fans in Node.
export async function streamLeaderboard(
  matchId: string,
  writePage: (matchRunId: string | null, entries: LeaderboardEntry[]) => Promise<void>,
): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const matchRunId = await currentRun(transaction, matchId);
    if (!matchRunId) return writePage(null, []);
    await transaction.$executeRaw`DECLARE standings NO SCROLL CURSOR FOR ${publicStandings(matchRunId)}`;
    for (;;) {
      const entries = await transaction.$queryRaw<LeaderboardEntry[]>`FETCH FORWARD 256 FROM standings`;
      await writePage(matchRunId, entries);
      if (entries.length < 256) break;
    }
    // Transaction-scoped cursors close on commit or rollback.
  }, { isolationLevel: "RepeatableRead", timeout: 15_000 });
}

type PersonalStats = Omit<LeaderboardEntry, "userId" | "name" | "rank"> & {
  rank: number | null;
  pendingPredictions: number;
  voidPredictions: number;
};

export async function getMyLeaderboard(matchId: string, userId: string) {
  return prisma.$transaction(async (transaction) => {
    const matchRunId = await currentRun(transaction, matchId);
    // Filter after ranking so the result is the user's global position.
    const [row] = matchRunId ? await transaction.$queryRaw<PersonalStats[]>`
      ${standings(matchRunId)}
      SELECT rank, COALESCE("totalPoints", 0) AS "totalPoints", "totalPredictions",
             "correctPredictions", "adjacentPredictions", "pendingPredictions", "voidPredictions", accuracy
      FROM ranked WHERE "userId" = ${userId}
    ` : [];
    const stats = row ?? {
      rank: null, totalPoints: 0, totalPredictions: 0, correctPredictions: 0,
      adjacentPredictions: 0, pendingPredictions: 0, voidPredictions: 0, accuracy: 0,
    };
    return {
      matchId, matchRunId, userId, ...stats,
      incorrectPredictions: stats.totalPredictions - stats.correctPredictions - stats.adjacentPredictions,
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function getLeaderboardUpdate(
  matchId: string,
  matchRunId: string,
  throughSeq: number,
): Promise<LeaderboardUpdate> {
  const leaderboard = await prisma.$queryRaw<LeaderboardEntry[]>`
    ${publicStandings(matchRunId, throughSeq)} LIMIT ${LIVE_LEADERBOARD_SIZE}
  `;
  return { type: "leaderboard_update", matchId, matchRunId, throughSeq, leaderboard };
}
