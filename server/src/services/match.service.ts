import { OverStatus } from "../generated/prisma/enums.js";
import { Prisma } from "../generated/prisma/client.js";
import {
  calculateRemainingBalls,
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
} from "../cricket/rules.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { ensureActiveMatchRun } from "../simulator/matchLifecycle.service.js";
import { simulateAndPublishDelivery } from "../simulator/delivery.service.js";
import {
  deliverySelect,
  type DeliveryRecord,
  serializeDelivery,
} from "./delivery.serializer.js";

const REPLAY_BATCH_SIZE = 500;
const REPEATABLE_READ = Prisma.TransactionIsolationLevel.RepeatableRead;

const matchListSelect = {
  id: true,
  status: true,
  currentSeq: true,
  oversPerInnings: true,
  teamA: {
    select: { id: true, name: true, abbreviation: true },
  },
  teamB: {
    select: { id: true, name: true, abbreviation: true },
  },
  matchRuns: {
    orderBy: { runNumber: "desc" },
    take: 1,
    select: {
      id: true,
      innings: {
        orderBy: { inningsNumber: "desc" },
        take: 1,
        select: {
          inningsNumber: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
          target: true,
          battingTeam: {
            select: { id: true, name: true, abbreviation: true },
          },
          bowlingTeam: {
            select: { id: true, name: true, abbreviation: true },
          },
        },
      },
    },
  },
} satisfies Prisma.MatchSelect;

const currentInningsSelect = {
  id: true,
  inningsNumber: true,
  totalRuns: true,
  wickets: true,
  legalBalls: true,
  target: true,
  battingTeam: {
    select: { id: true, name: true, abbreviation: true },
  },
  bowlingTeam: {
    select: { id: true, name: true, abbreviation: true },
  },
  striker: {
    select: { id: true, name: true, battingOrder: true },
  },
  nonStriker: {
    select: { id: true, name: true, battingOrder: true },
  },
  bowler: {
    select: { id: true, name: true, battingOrder: true },
  },
} satisfies Prisma.InningsSelect;

const currentOverSelect = {
  id: true,
  overNumber: true,
  status: true,
  totalRuns: true,
  legalBalls: true,
  startedAt: true,
  completedAt: true,
} satisfies Prisma.OverSelect;

function formatMatchStatus(status: string): string {
  return status.toLowerCase();
}

export async function listMatches() {
  const matches = await prisma.$transaction(
    (transaction) =>
      transaction.match.findMany({
        orderBy: { createdAt: "desc" },
        select: matchListSelect,
      }),
    { isolationLevel: REPEATABLE_READ },
  );

  return {
    matches: matches.map((match) => {
      const currentRun = match.matchRuns[0];
      const innings = currentRun?.innings[0];

      return {
        id: match.id,
        status: formatMatchStatus(match.status),
        teamA: match.teamA,
        teamB: match.teamB,
        currentMatchRunId: currentRun?.id ?? null,
        inningsNumber: innings?.inningsNumber ?? null,
        battingTeam: innings?.battingTeam ?? null,
        bowlingTeam: innings?.bowlingTeam ?? null,
        score: innings
          ? {
              totalRuns: innings.totalRuns,
              wickets: innings.wickets,
              legalBalls: innings.legalBalls,
              overs: formatOvers(innings.legalBalls),
              runRate: calculateRunRate(
                innings.totalRuns,
                innings.legalBalls,
              ),
              target: innings.target,
            }
          : null,
        currentSeq: match.currentSeq,
      };
    }),
  };
}

export async function getMatchSnapshot(matchId: string) {
  return prisma.$transaction(
    async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          status: true,
          currentSeq: true,
          oversPerInnings: true,
          teamA: {
            select: { id: true, name: true, abbreviation: true },
          },
          teamB: {
            select: { id: true, name: true, abbreviation: true },
          },
          matchRuns: {
            orderBy: { runNumber: "desc" },
            take: 1,
            select: { id: true, runNumber: true },
          },
        },
      });

      if (!match) {
        throw new AppError("Match not found", 404);
      }

      const currentRun = match.matchRuns[0];
      const innings = currentRun
        ? await transaction.innings.findMany({
            where: { matchRunId: currentRun.id },
            orderBy: { inningsNumber: "desc" },
            select: currentInningsSelect,
          })
        : [];
      const currentInnings = innings[0];
      let currentOver = currentInnings
        ? await transaction.over.findFirst({
            where: {
              inningsId: currentInnings.id,
              status: OverStatus.LIVE,
            },
            orderBy: { overNumber: "asc" },
            select: currentOverSelect,
          })
        : null;

      if (currentInnings && !currentOver) {
        currentOver = await transaction.over.findFirst({
          where: {
            inningsId: currentInnings.id,
            status: OverStatus.UPCOMING,
          },
          orderBy: { overNumber: "asc" },
          select: currentOverSelect,
        });
      }

      if (currentInnings && !currentOver) {
        currentOver = await transaction.over.findFirst({
          where: {
            inningsId: currentInnings.id,
            status: OverStatus.COMPLETED,
          },
          orderBy: { overNumber: "desc" },
          select: currentOverSelect,
        });
      }

      // Sequences are contiguous across runs. Bound the index scan even when
      // the new run has fewer than twelve deliveries (including zero).
      const latestBalls =
        currentRun
          ? await transaction.ball.findMany({
              where: {
                matchId,
                seq: { gt: match.currentSeq - 12, lte: match.currentSeq },
                over: { innings: { matchRunId: currentRun.id } },
              },
              orderBy: { seq: "desc" },
              take: 12,
              select: deliverySelect,
            })
          : [];

      const remainingLegalDeliveries = currentInnings
        ? calculateRemainingBalls(
            match.oversPerInnings,
            currentInnings.legalBalls,
          )
        : null;
      const target = currentInnings?.target ?? null;
      const remainingRuns =
        currentInnings && target !== null
          ? Math.max(0, target - currentInnings.totalRuns)
          : null;
      const requiredRunRate =
        currentInnings && target !== null && remainingLegalDeliveries !== null
          ? calculateRequiredRunRate(
              target,
              currentInnings.totalRuns,
              remainingLegalDeliveries,
            )
          : null;
      const currentOverDeliveryCount = currentOver
        ? await transaction.ball.count({
            where: { overId: currentOver.id },
          })
        : 0;

      return {
        match: {
          id: match.id,
          status: formatMatchStatus(match.status),
          oversPerInnings: match.oversPerInnings,
          teamA: match.teamA,
          teamB: match.teamB,
        },
        currentMatchRunId: currentRun?.id ?? null,
        currentInnings: currentInnings
          ? {
              inningsNumber: currentInnings.inningsNumber,
              battingTeam: currentInnings.battingTeam,
              bowlingTeam: currentInnings.bowlingTeam,
              totalRuns: currentInnings.totalRuns,
              wickets: currentInnings.wickets,
              legalBalls: currentInnings.legalBalls,
              overs: formatOvers(currentInnings.legalBalls),
              runRate: calculateRunRate(
                currentInnings.totalRuns,
                currentInnings.legalBalls,
              ),
              target,
              remainingRuns,
              requiredRunRate,
              remainingLegalDeliveries,
              striker: currentInnings.striker,
              nonStriker: currentInnings.nonStriker,
              bowler: currentInnings.bowler,
              currentOver: currentOver
                ? {
                    overNumber: currentOver.overNumber,
                    status: formatMatchStatus(currentOver.status),
                    totalRuns: currentOver.totalRuns,
                    legalBalls: currentOver.legalBalls,
                    deliveryCount: currentOverDeliveryCount,
                  }
                : null,
            }
          : null,
        last12Deliveries: latestBalls
          .reverse()
          .map((ball) => serializeDelivery(ball)),
        currentSeq: match.currentSeq,
      };
    },
    { isolationLevel: REPEATABLE_READ },
  );
}

export async function getCommentaryPage(matchId: string, runId: string, before: number) {
  const size = 20;
  const run = await prisma.matchRun.findFirst({
    where: { matchId }, orderBy: { runNumber: "desc" }, select: { id: true },
  });
  if (!run) throw new AppError("Match run not found", 404);
  if (run.id !== runId) throw new AppError("Match run changed", 409);

  const rows = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gte: before - size - 1, lt: before },
      over: { innings: { matchRunId: runId } },
    },
    orderBy: { seq: "desc" }, take: size + 1, select: deliverySelect,
  });
  return { balls: rows.slice(0, size).reverse().map(serializeDelivery), hasMore: rows.length > size };
}

export async function getDeliveryReplay(matchId: string, since: number) {
  return prisma.$transaction(
    async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: { currentSeq: true },
      });

      if (!match) {
        throw new AppError("Match not found", 404);
      }

      const boundary = match.currentSeq;
      const records: DeliveryRecord[] = [];
      let cursor = since;

      while (cursor < boundary) {
        const batch = await transaction.ball.findMany({
          where: {
            matchId,
            seq: { gt: cursor, lte: boundary },
          },
          orderBy: { seq: "asc" },
          take: REPLAY_BATCH_SIZE,
          select: deliverySelect,
        });

        if (batch.length === 0) {
          break;
        }

        records.push(...batch);
        const lastBall = batch[batch.length - 1];
        if (!lastBall) {
          break;
        }

        cursor = lastBall.seq;
        if (batch.length < REPLAY_BATCH_SIZE) {
          break;
        }
      }

      return { balls: records.map((ball) => serializeDelivery(ball)) };
    },
    { isolationLevel: REPEATABLE_READ },
  );
}

export async function simulateMatchDelivery(matchId: string) {
  await ensureActiveMatchRun(matchId);
  const result = await simulateAndPublishDelivery(matchId);
  return result.event;
}
