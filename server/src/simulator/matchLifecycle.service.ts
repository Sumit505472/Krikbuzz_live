import {
  InningsStatus,
  MatchRunStatus,
  OverStatus,
} from "../generated/prisma/enums.js";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";

export interface ActiveMatchRun {
  id: string;
  runNumber: number;
  created: boolean;
}

type Transaction = Prisma.TransactionClient;

function stateConflict(message: string): AppError {
  return new AppError(message, 409);
}

async function initializeFirstInnings(
  transaction: Transaction,
  match: {
    id: string;
    teamAId: string;
    teamBId: string;
    oversPerInnings: number;
  },
  matchRunId: string,
): Promise<void> {
  if (
    match.oversPerInnings <= 0 ||
    match.teamAId === match.teamBId
  ) {
    throw stateConflict("Match configuration cannot initialize an innings");
  }

  const batters = await transaction.player.findMany({
    where: { teamId: match.teamAId },
    orderBy: { battingOrder: "asc" },
    select: { id: true, battingOrder: true },
  });
  const firstBowler = await transaction.player.findFirst({
    where: { teamId: match.teamBId, canBowl: true },
    orderBy: { battingOrder: "asc" },
    select: { id: true },
  });

  if (
    batters.length !== 11 ||
    batters.some((player, index) => player.battingOrder !== index + 1) ||
    !firstBowler
  ) {
    throw stateConflict(
      "Match teams need eleven ordered batters and an eligible bowler",
    );
  }

  const striker = batters[0];
  const nonStriker = batters[1];
  if (!striker || !nonStriker) {
    throw stateConflict("Match batting lineup is incomplete");
  }

  const innings = await transaction.innings.create({
    data: {
      matchId: match.id,
      matchRunId,
      inningsNumber: 1,
      battingTeamId: match.teamAId,
      bowlingTeamId: match.teamBId,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      strikerId: striker.id,
      nonStrikerId: nonStriker.id,
      bowlerId: firstBowler.id,
      nextBatterIndex: 2,
      status: InningsStatus.LIVE,
    },
    select: { id: true },
  });

  await transaction.over.create({
    data: {
      matchId: match.id,
      inningsId: innings.id,
      overNumber: 1,
      status: OverStatus.UPCOMING,
    },
  });
}

export async function ensureActiveMatchRun(
  matchId: string,
): Promise<ActiveMatchRun> {
  if (typeof matchId !== "string" || matchId.trim().length === 0) {
    throw new AppError("Match ID is required", 400);
  }

  return prisma.$transaction(
    async (transaction) => {
      const lockedMatch = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Match"
        WHERE "id" = ${matchId}
        FOR UPDATE
      `;

      if (lockedMatch.length === 0) {
        throw new AppError("Match not found", 404);
      }

      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          teamAId: true,
          teamBId: true,
          oversPerInnings: true,
        },
      });

      if (!match) {
        throw new AppError("Match not found", 404);
      }

      const activeRuns = await transaction.matchRun.findMany({
        where: { matchId, status: MatchRunStatus.LIVE },
        orderBy: { runNumber: "desc" },
        take: 2,
        select: { id: true, runNumber: true },
      });

      if (activeRuns.length > 1) {
        throw stateConflict("Match has multiple active runs");
      }

      const existingRun = activeRuns[0];
      if (existingRun) {
        return { ...existingRun, created: false };
      }

      const previousRun = await transaction.matchRun.findFirst({
        where: { matchId },
        orderBy: { runNumber: "desc" },
        select: { runNumber: true, status: true },
      });

      if (previousRun && previousRun.status !== MatchRunStatus.COMPLETED) {
        throw stateConflict(
          "The latest match run is not completed and cannot be replaced",
        );
      }

      const runNumber = (previousRun?.runNumber ?? 0) + 1;
      if (!Number.isSafeInteger(runNumber)) {
        throw stateConflict("Match run number exceeds the safe integer range");
      }

      const nextRun = await transaction.matchRun.create({
        data: {
          matchId,
          runNumber,
          status: MatchRunStatus.LIVE,
        },
        select: { id: true, runNumber: true },
      });

      await initializeFirstInnings(transaction, match, nextRun.id);

      return { ...nextRun, created: true };
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
}
