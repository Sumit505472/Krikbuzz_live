import {
  InningsStatus,
  MatchRunStatus,
  MatchStatus,
  OverStatus,
} from "../generated/prisma/enums.js";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import {
  predictionBucketLabels,
  runsToPredictionBucket,
  toPredictionBucketLabel,
  toPrismaPredictionBucket,
  type PredictionBucketLabel,
} from "../utils/predictionBucket.js";
import type { SubmitPredictionInput } from "../validators/prediction.validator.js";

type Transaction = Prisma.TransactionClient;

type MatchForPrediction = {
  id: string;
  status: MatchStatus;
  oversPerInnings: number;
};

type ActiveInnings = {
  id: string;
  matchId: string;
  matchRunId: string;
  inningsNumber: number;
  legalBalls: number;
  status: InningsStatus;
};

type OverForPrediction = {
  id: string;
  inningsId: string;
  matchId: string;
  overNumber: number;
  status: OverStatus;
  startedAt: Date | null;
};

interface PredictionContext {
  match: MatchForPrediction;
  matchRunId: string | null;
  innings: ActiveInnings | null;
  overs: OverForPrediction[];
  expectedOver: number | null;
  eligibleOver: OverForPrediction | null;
  closedReason: "MATCH_NOT_ACTIVE" | "NO_UPCOMING_OVER" | null;
}

export interface PredictionOpportunity {
  matchId: string;
  matchRunId: string | null;
  innings: number | null;
  over: number | null;
  isOpen: boolean;
  availableBuckets: readonly PredictionBucketLabel[];
  closedReason?: "MATCH_NOT_ACTIVE" | "NO_UPCOMING_OVER";
}

export interface CreatedPrediction {
  id: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucketLabel;
  points: number | null;
}

export interface UserPrediction {
  id: string;
  innings: number;
  over: number;
  bucket: PredictionBucketLabel;
  points: number | null;
  status: "pending" | "scored" | "void";
  actualRuns: number | null;
  actualBucket: PredictionBucketLabel | null;
  scoredAt: Date | null;
  submittedAt: Date;
}

function predictionError(message: string, code: string): AppError {
  return new AppError(message, 409, code);
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    error.code === "P2002";
}

async function getPredictionContext(
  transaction: Transaction,
  match: MatchForPrediction,
): Promise<PredictionContext> {
  if (match.status !== MatchStatus.LIVE) {
    return {
      match,
      matchRunId: null,
      innings: null,
      overs: [],
      expectedOver: null,
      eligibleOver: null,
      closedReason: "MATCH_NOT_ACTIVE",
    };
  }

  const liveRuns = await transaction.matchRun.findMany({
    where: { matchId: match.id, status: MatchRunStatus.LIVE },
    orderBy: { runNumber: "desc" },
    take: 2,
    select: { id: true },
  });
  if (liveRuns.length !== 1 || !liveRuns[0]) {
    return {
      match,
      matchRunId: null,
      innings: null,
      overs: [],
      expectedOver: null,
      eligibleOver: null,
      closedReason: "MATCH_NOT_ACTIVE",
    };
  }

  const matchRunId = liveRuns[0].id;
  const activeInnings = await transaction.innings.findMany({
    where: { matchId: match.id, matchRunId, status: InningsStatus.LIVE },
    orderBy: { inningsNumber: "asc" },
    take: 2,
    select: {
      id: true,
      matchId: true,
      matchRunId: true,
      inningsNumber: true,
      legalBalls: true,
      status: true,
    },
  });
  if (activeInnings.length !== 1 || !activeInnings[0]) {
    return {
      match,
      matchRunId,
      innings: null,
      overs: [],
      expectedOver: null,
      eligibleOver: null,
      closedReason: "MATCH_NOT_ACTIVE",
    };
  }

  const innings = activeInnings[0];
  const overs = await transaction.over.findMany({
    where: { matchId: match.id, inningsId: innings.id },
    orderBy: { overNumber: "asc" },
    select: {
      id: true,
      inningsId: true,
      matchId: true,
      overNumber: true,
      status: true,
      startedAt: true,
    },
  });

  const liveOvers = overs.filter((over) => over.status === OverStatus.LIVE);
  if (liveOvers.length > 1) {
    return {
      match,
      matchRunId,
      innings,
      overs,
      expectedOver: null,
      eligibleOver: null,
      closedReason: "NO_UPCOMING_OVER",
    };
  }

  const liveOver = liveOvers[0];
  const completedOverNumber = overs.reduce(
    (highest, over) => over.status === OverStatus.COMPLETED
      ? Math.max(highest, over.overNumber)
      : highest,
    0,
  );
  const expectedOver = liveOver
    ? liveOver.overNumber + 1
    : completedOverNumber + 1;

  if (expectedOver > match.oversPerInnings) {
    return {
      match,
      matchRunId,
      innings,
      overs,
      expectedOver,
      eligibleOver: null,
      closedReason: "NO_UPCOMING_OVER",
    };
  }

  const candidate = overs.find((over) => over.overNumber === expectedOver) ?? null;
  const eligibleOver = candidate?.status === OverStatus.UPCOMING && candidate.startedAt === null
    ? candidate
    : null;

  return {
    match,
    matchRunId,
    innings,
    overs,
    expectedOver,
    eligibleOver,
    closedReason: eligibleOver ? null : "NO_UPCOMING_OVER",
  };
}

function opportunityFromContext(
  matchId: string,
  context: PredictionContext,
): PredictionOpportunity {
  return {
    matchId,
    matchRunId: context.matchRunId,
    innings: context.innings?.inningsNumber ?? null,
    over: context.eligibleOver?.overNumber ?? null,
    isOpen: context.eligibleOver !== null,
    availableBuckets: predictionBucketLabels,
    ...(context.closedReason ? { closedReason: context.closedReason } : {}),
  };
}

async function readMatch(
  transaction: Transaction,
  matchId: string,
): Promise<MatchForPrediction> {
  const match = await transaction.match.findUnique({
    where: { id: matchId },
    select: { id: true, status: true, oversPerInnings: true },
  });
  if (!match) throw new AppError("Match not found", 404);
  return match;
}

export async function getCurrentPredictionOpportunity(
  matchId: string,
): Promise<PredictionOpportunity> {
  return prisma.$transaction(async (transaction) => {
    const match = await readMatch(transaction, matchId);
    const context = await getPredictionContext(transaction, match);
    return opportunityFromContext(matchId, context);
  }, { isolationLevel: "RepeatableRead", maxWait: 5_000, timeout: 5_000 });
}

function throwForIneligibleTarget(
  context: PredictionContext,
  input: SubmitPredictionInput,
): asserts context is PredictionContext & {
  innings: ActiveInnings;
  matchRunId: string;
  eligibleOver: OverForPrediction;
} {
  if (!context.innings || !context.matchRunId) {
    throw predictionError("The match has no active prediction window", "MATCH_NOT_ACTIVE");
  }
  if (input.innings !== context.innings.inningsNumber) {
    throw predictionError("Predictions are only open for the active innings", "INVALID_PREDICTION_OVER");
  }
  if (input.over > context.match.oversPerInnings) {
    throw predictionError("The requested over is outside this innings", "INVALID_PREDICTION_OVER");
  }

  const requestedOver = context.overs.find((over) => over.overNumber === input.over);
  if (requestedOver && (requestedOver.status !== OverStatus.UPCOMING || requestedOver.startedAt !== null)) {
    throw predictionError("This over has already started or completed", "PREDICTION_LOCKED");
  }
  if (!context.eligibleOver || context.eligibleOver.overNumber !== input.over) {
    throw predictionError("Only the immediate upcoming over can be predicted", "INVALID_PREDICTION_OVER");
  }
}

export async function submitPrediction(
  matchId: string,
  userId: string,
  input: SubmitPredictionInput,
): Promise<CreatedPrediction> {
  try {
    return await prisma.$transaction(async (transaction) => {
      const lockedMatches = await transaction.$queryRaw<Array<{
        id: string;
        status: MatchStatus;
        oversPerInnings: number;
      }>>`
        SELECT "id", "status", "oversPerInnings"
        FROM "Match"
        WHERE "id" = ${matchId}
        FOR SHARE
      `;
      const lockedMatch = lockedMatches[0];
      if (!lockedMatch) throw new AppError("Match not found", 404);

      const initialContext = await getPredictionContext(transaction, lockedMatch);
      throwForIneligibleTarget(initialContext, input);

      const lockedOvers = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Over"
        WHERE "matchId" = ${matchId}
          AND "inningsId" = ${initialContext.innings.id}
          AND "overNumber" = ${input.over}
        FOR SHARE
      `;
      const lockedOver = lockedOvers[0];
      if (!lockedOver) {
        throw predictionError("The upcoming over is not prepared", "PREDICTION_LOCKED");
      }

      // Re-read persisted state after both locks. The simulator uses Match FOR
      // UPDATE followed by Over FOR UPDATE, so it cannot start a delivery here.
      const refreshedMatch = await readMatch(transaction, matchId);
      const refreshedContext = await getPredictionContext(transaction, refreshedMatch);
      throwForIneligibleTarget(refreshedContext, input);
      if (refreshedContext.eligibleOver.id !== lockedOver.id ||
          refreshedContext.matchRunId !== initialContext.matchRunId ||
          refreshedContext.innings.id !== initialContext.innings.id) {
        throw predictionError("The prediction window changed; reload and try again", "PREDICTION_LOCKED");
      }

      const created = await transaction.prediction.create({
        data: {
          userId,
          overId: lockedOver.id,
          bucket: toPrismaPredictionBucket(input.bucket),
        },
        select: {
          id: true,
          bucket: true,
          points: true,
          over: {
            select: {
              matchId: true,
              overNumber: true,
              innings: { select: { inningsNumber: true } },
            },
          },
        },
      });

      return {
        id: created.id,
        matchId: created.over.matchId,
        innings: created.over.innings.inningsNumber,
        over: created.over.overNumber,
        bucket: toPredictionBucketLabel(created.bucket),
        points: created.points,
      };
    }, { maxWait: 5_000, timeout: 5_000 });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw predictionError("You already predicted this over", "PREDICTION_ALREADY_EXISTS");
    }
    throw error;
  }
}

export async function getMyPredictionHistory(
  matchId: string,
  userId: string,
): Promise<{ matchId: string; matchRunId: string | null; predictions: UserPrediction[] }> {
  const matchExists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!matchExists) throw new AppError("Match not found", 404);

  const currentRun = await prisma.matchRun.findFirst({
    where: { matchId },
    orderBy: { runNumber: "desc" },
    select: { id: true },
  });
  if (!currentRun) return { matchId, matchRunId: null, predictions: [] };

  const rows = await prisma.prediction.findMany({
    where: {
      userId,
      over: { matchId, innings: { matchRunId: currentRun.id } },
    },
    select: {
      id: true,
      bucket: true,
      points: true,
      scoredAt: true,
      createdAt: true,
      over: {
        select: {
          overNumber: true,
          totalRuns: true,
          status: true,
          legalBalls: true,
          innings: { select: { inningsNumber: true } },
        },
      },
    },
  });

  const predictions = rows.map((row): UserPrediction => ({
    id: row.id,
    innings: row.over.innings.inningsNumber,
    over: row.over.overNumber,
    bucket: toPredictionBucketLabel(row.bucket),
    points: row.points,
    status: row.scoredAt === null ? "pending" : row.points === null ? "void" : "scored",
    actualRuns: row.over.status === OverStatus.COMPLETED ? row.over.totalRuns : null,
    actualBucket: row.over.legalBalls === 6 ? runsToPredictionBucket(row.over.totalRuns) : null,
    scoredAt: row.scoredAt,
    submittedAt: row.createdAt,
  })).sort((left, right) => left.innings - right.innings || left.over - right.over);

  return { matchId, matchRunId: currentRun.id, predictions };
}
