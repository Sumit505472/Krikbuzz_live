import {
  CommentaryStatus,
  ExtraType,
  InningsStatus,
  MatchRunStatus,
  OverStatus,
} from "../generated/prisma/enums.js";
import type { Prisma } from "../generated/prisma/client.js";
import { applyDelivery } from "../cricket/scoring.js";
import {
  calculateRunRate,
  formatOvers,
} from "../cricket/rules.js";
import { selectNextBowler } from "../cricket/bowler.js";
import { generateDelivery } from "../cricket/generator.js";
import type { CricketState } from "../cricket/types.js";
import { prisma } from "../config/prisma.js";
import { publishCommittedDelivery, publishLeaderboardUpdate } from "../realtime/publisher.js";
import { settleOverPredictions, voidUnplayedOvers } from "../services/predictionSettlement.service.js";
import { deliverySelect, serializeDelivery } from "../services/delivery.serializer.js";
import { AppError } from "../utils/AppError.js";
import {
  mapPersistedStateToCricketState,
  StateMappingError,
} from "./state.mapper.js";
import type {
  SimulateNextDeliveryOptions,
  SimulatedDeliveryResult,
} from "./types.js";
import { env } from "../config/env.js";
import {
  generateDeterministicCommentary,
  isSignificantCommentaryEvent,
  isAiCommentaryEnabled,
} from "../services/commentary.service.js";
import { dispatchPendingCommentaryJobs } from "../queue/commentary.dispatch.js";
import { dispatchPendingSummaryJobs } from "../queue/summary.dispatch.js";

type Transaction = Prisma.TransactionClient;

interface MatchState {
  id: string;
  teamAId: string;
  teamBId: string;
  oversPerInnings: number;
}

interface ActiveInnings {
  id: string;
  matchId: string;
  matchRunId: string;
  inningsNumber: number;
  battingTeamId: string;
  bowlingTeamId: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  nextBatterIndex: number;
  status: string;
}

function stateConflict(message: string): AppError {
  return new AppError(message, 409);
}

async function loadCompletedBowlingUsage(
  transaction: Transaction,
  inningsId: string,
): Promise<Map<string, number>> {
  const completedOvers = await transaction.over.findMany({
    where: {
      inningsId,
      status: OverStatus.COMPLETED,
      legalBalls: 6,
    },
    select: { id: true },
  });

  if (completedOvers.length === 0) {
    return new Map();
  }

  const balls = await transaction.ball.findMany({
    where: { overId: { in: completedOvers.map((over) => over.id) } },
    select: { overId: true, bowlerId: true },
  });
  const bowlersByOver = new Map<string, Set<string>>();

  for (const ball of balls) {
    const bowlerIds = bowlersByOver.get(ball.overId) ?? new Set<string>();
    bowlerIds.add(ball.bowlerId);
    bowlersByOver.set(ball.overId, bowlerIds);
  }

  const usage = new Map<string, number>();

  for (const over of completedOvers) {
    const bowlerIds = bowlersByOver.get(over.id);

    if (!bowlerIds || bowlerIds.size !== 1) {
      throw stateConflict(
        "A completed over must contain deliveries from exactly one bowler",
      );
    }

    const [bowlerId] = bowlerIds;
    if (!bowlerId) {
      throw stateConflict("A completed over is missing its bowler");
    }

    usage.set(bowlerId, (usage.get(bowlerId) ?? 0) + 1);
  }

  return usage;
}

async function ensureUpcomingOver(
  transaction: Transaction,
  matchId: string,
  inningsId: string,
  overNumber: number,
): Promise<void> {
  const over = await transaction.over.upsert({
    where: {
      inningsId_overNumber: { inningsId, overNumber },
    },
    create: {
      matchId,
      inningsId,
      overNumber,
      status: OverStatus.UPCOMING,
    },
    update: {},
    select: { status: true },
  });

  if (over.status !== OverStatus.UPCOMING) {
    throw stateConflict(`Over ${overNumber} is not in the upcoming state`);
  }
}

async function createSecondInnings(
  transaction: Transaction,
  match: MatchState,
  matchRunId: string,
  firstInnings: ActiveInnings,
  target: number,
  rng: SimulateNextDeliveryOptions["rng"],
): Promise<void> {
  if (
    firstInnings.inningsNumber !== 1 ||
    firstInnings.battingTeamId === firstInnings.bowlingTeamId ||
    ![match.teamAId, match.teamBId].includes(firstInnings.battingTeamId) ||
    ![match.teamAId, match.teamBId].includes(firstInnings.bowlingTeamId)
  ) {
    throw stateConflict("Cannot initialize the second innings from this team state");
  }

  const existingSecondInnings = await transaction.innings.findUnique({
    where: {
      matchRunId_inningsNumber: {
        matchRunId,
        inningsNumber: 2,
      },
    },
    select: { id: true },
  });

  if (existingSecondInnings) {
    throw stateConflict("The second innings has already been initialized");
  }

  const battingTeamId = firstInnings.bowlingTeamId;
  const bowlingTeamId = firstInnings.battingTeamId;
  const batters = await transaction.player.findMany({
    where: { teamId: battingTeamId },
    orderBy: { battingOrder: "asc" },
    select: { id: true, battingOrder: true },
  });
  const bowlers = await transaction.player.findMany({
    where: { teamId: bowlingTeamId, canBowl: true },
    orderBy: { battingOrder: "asc" },
    select: { id: true, name: true, battingOrder: true, canBowl: true },
  });

  if (
    batters.length !== 11 ||
    batters.some((player, index) => player.battingOrder !== index + 1) ||
    bowlers.length === 0
  ) {
    throw stateConflict("Second innings teams need eleven batters and an eligible bowler");
  }

  const firstBowler = selectNextBowler({
    eligiblePlayers: bowlers,
    previousBowlerId: null,
    completedOversPerBowler: new Map(),
    maxInningsOvers: match.oversPerInnings,
    rng,
  });
  const striker = batters[0];
  const nonStriker = batters[1];

  if (!striker || !nonStriker) {
    throw stateConflict("Second innings batting lineup is incomplete");
  }

  const innings = await transaction.innings.create({
    data: {
      matchId: match.id,
      matchRunId,
      inningsNumber: 2,
      battingTeamId,
      bowlingTeamId,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      target,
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

export async function simulateNextDelivery(
  matchId: string,
  options: SimulateNextDeliveryOptions = {},
): Promise<SimulatedDeliveryResult> {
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
        select: { id: true },
      });

      if (activeRuns.length !== 1) {
        throw stateConflict(
          activeRuns.length === 0
            ? "Match has no active run"
            : "Match has multiple active runs",
        );
      }

      const matchRun = activeRuns[0];
      if (!matchRun) {
        throw stateConflict("Match has no active run");
      }

      const activeInnings = await transaction.innings.findMany({
        where: {
          matchRunId: matchRun.id,
          status: InningsStatus.LIVE,
        },
        orderBy: { inningsNumber: "asc" },
        take: 2,
        select: {
          id: true,
          matchId: true,
          matchRunId: true,
          inningsNumber: true,
          battingTeamId: true,
          bowlingTeamId: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
          target: true,
          strikerId: true,
          nonStrikerId: true,
          bowlerId: true,
          nextBatterIndex: true,
          status: true,
        },
      });

      if (activeInnings.length !== 1) {
        throw stateConflict(
          activeInnings.length === 0
            ? "Match run has no active innings"
            : "Match run has multiple active innings",
        );
      }

      const innings = activeInnings[0];
      if (!innings) {
        throw stateConflict("Match run has no active innings");
      }

      const lockedOverRows = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Over"
        WHERE "inningsId" = ${innings.id}
          AND "status" IN ('LIVE', 'UPCOMING')
        ORDER BY
          CASE WHEN "status" = 'LIVE' THEN 0 ELSE 1 END,
          "overNumber" ASC
        LIMIT 1
        FOR UPDATE
      `;

      const lockedOver = lockedOverRows[0];
      if (!lockedOver) {
        throw stateConflict("Active innings has no live or upcoming over");
      }

      const over = await transaction.over.findUnique({
        where: { id: lockedOver.id },
        select: {
          id: true,
          inningsId: true,
          matchId: true,
          overNumber: true,
          totalRuns: true,
          legalBalls: true,
          startedAt: true,
          status: true,
        },
      });

      if (
        !over ||
        (over.status !== OverStatus.LIVE &&
          over.status !== OverStatus.UPCOMING)
      ) {
        throw stateConflict("Locked over is no longer active");
      }
      if (
        over.overNumber > match.oversPerInnings ||
        innings.matchId !== match.id ||
        innings.matchRunId !== matchRun.id ||
        innings.battingTeamId === innings.bowlingTeamId
      ) {
        throw stateConflict("Persisted match, innings, or over state is inconsistent");
      }

      const [battingLineup, eligibleBowlers] = await Promise.all([
        transaction.player.findMany({
          where: { teamId: innings.battingTeamId },
          orderBy: { battingOrder: "asc" },
          select: { id: true, name: true, battingOrder: true, canBowl: true },
        }),
        transaction.player.findMany({
          where: { teamId: innings.bowlingTeamId, canBowl: true },
          orderBy: { battingOrder: "asc" },
          select: { id: true, name: true, battingOrder: true, canBowl: true },
        }),
      ]);

      const bowlingUsage = await loadCompletedBowlingUsage(
        transaction,
        innings.id,
      );

      let state: CricketState;
      try {
        state = mapPersistedStateToCricketState({
          innings,
          over,
          battingLineup,
          maxOvers: match.oversPerInnings,
        });
      } catch (error) {
        if (error instanceof StateMappingError) {
          throw stateConflict(error.message);
        }

        throw error;
      }

      const bowler = eligibleBowlers.find(
        (player) => player.id === state.bowlerId,
      );
      const strikerId = state.strikerId;
      const nonStrikerId = state.nonStrikerId;
      const batter = battingLineup.find((player) => player.id === strikerId);
      const nonStriker = battingLineup.find(
        (player) => player.id === nonStrikerId,
      );

      if (!bowler || !batter || !nonStriker) {
        throw stateConflict(
          "Persisted innings references a missing or ineligible player",
        );
      }

      const outcome =
        options.delivery ??
        (options.rng ? generateDelivery({ rng: options.rng }) : generateDelivery());
      const deliveryResult = applyDelivery(state, outcome);
      const deliveryNumber =
        (await transaction.ball.count({ where: { overId: over.id } })) + 1;
      const now = new Date();

      const sequence = await transaction.match.update({
        where: { id: match.id },
        data: { currentSeq: { increment: 1 } },
        select: { currentSeq: true },
      });

      const ball = await transaction.ball.create({
        select: deliverySelect,
        data: {
          matchId: match.id,
          overId: over.id,
          seq: sequence.currentSeq,
          deliveryNumber,
          batterId: batter.id,
          nonStrikerId: nonStriker.id,
          bowlerId: bowler.id,
          batterRuns: deliveryResult.batterRuns,
          extraRuns: deliveryResult.extraRuns,
          extraType:
            outcome.type === "WIDE"
              ? ExtraType.WIDE
              : outcome.type === "NO_BALL"
                ? ExtraType.NO_BALL
                : null,
          isLegal: deliveryResult.isLegal,
          isWicket: deliveryResult.wicketFell,
          dismissedPlayerId: deliveryResult.dismissedPlayerId ?? null,
          scoreAfter: deliveryResult.state.totalRuns,
          wicketsAfter: deliveryResult.state.wickets,
          legalBallsAfter: deliveryResult.state.legalBalls,
          commentaryStatus: CommentaryStatus.PENDING,
          commentary: null,
        },
      });
      const deterministicCommentary = generateDeterministicCommentary({
        batterName: batter.name,
        bowlerName: bowler.name,
        dismissedName: deliveryResult.dismissedPlayerId
          ? null
          : null,
        batterRuns: deliveryResult.batterRuns,
        extraRuns: deliveryResult.extraRuns,
        extraType: outcome.type === "WIDE"
          ? ExtraType.WIDE
          : outcome.type === "NO_BALL"
            ? ExtraType.NO_BALL
            : null,
        isLegal: deliveryResult.isLegal,
        isWicket: deliveryResult.wicketFell,
        totalRuns: deliveryResult.deliveryRuns,
        score: deliveryResult.state.totalRuns,
        wickets: deliveryResult.state.wickets,
        target: state.target ?? null,
        ballsRemaining: Math.max(match.oversPerInnings * 6 - deliveryResult.state.legalBalls, 0),
        over: over.overNumber,
        deliveryNumber,
        overCompleted: deliveryResult.isOverCompleted,
        inningsCompleted: deliveryResult.isInningsCompleted,
      });

      await transaction.ball.update({
        where: { id: ball.id },
        data: {
          commentary: deterministicCommentary,
          commentaryStatus: CommentaryStatus.PENDING,
          commentarySource: "DETERMINISTIC",
          commentaryUpdatedAt: now,
        },
      });

      const aiMode = env.AI_COMMENTARY_MODE;
      const eligible = aiMode === "ALL_EVENTS" || (
        aiMode === "KEY_EVENTS" &&
        isSignificantCommentaryEvent({
          batterRuns: deliveryResult.batterRuns,
          isWicket: deliveryResult.wicketFell,
          score: deliveryResult.state.totalRuns,
          previousScore: deliveryResult.state.totalRuns - deliveryResult.deliveryRuns,
          overCompleted: deliveryResult.isOverCompleted,
          inningsCompleted: deliveryResult.isInningsCompleted,
        })
      );
      if (isAiCommentaryEnabled(aiMode) && eligible) {
        await transaction.commentaryOutbox.upsert({
          where: { ballId: ball.id },
          create: {
            ballId: ball.id,
            matchId: match.id,
            seq: sequence.currentSeq,
          },
          update: {},
        });
      }

      const commentaryBall = await transaction.ball.findUniqueOrThrow({
        where: { id: ball.id },
        select: deliverySelect,
      });

      if (
        deliveryResult.isOverCompleted &&
        deliveryResult.completedOverRuns === undefined
      ) {
        throw stateConflict("Completed over is missing its total runs");
      }

      const overCompleted = deliveryResult.isOverCompleted;
      const terminalPartialOver =
        deliveryResult.isInningsCompleted && !deliveryResult.isOverCompleted;

      await transaction.over.update({
        where: { id: over.id },
        data: {
          totalRuns: overCompleted
            ? deliveryResult.completedOverRuns
            : deliveryResult.state.currentOverRuns,
          legalBalls: overCompleted
            ? 6
            : deliveryResult.state.currentOverLegalBalls,
          status:
            overCompleted || deliveryResult.isInningsCompleted
              ? OverStatus.COMPLETED
              : OverStatus.LIVE,
          startedAt: over.startedAt ?? now,
          ...(overCompleted || deliveryResult.isInningsCompleted
            ? { completedAt: now }
            : {}),
        },
      });

      // A completed over with fewer than six legal balls is a terminal partial over.
      if (terminalPartialOver && deliveryResult.state.currentOverLegalBalls >= 6) {
        throw stateConflict("Terminal partial over has an invalid legal-ball count");
      }

      if (overCompleted || terminalPartialOver) {
        // The persisted over contains completedOverRuns, including all extras.
        await settleOverPredictions(transaction, over.id, now);
      }
      if (deliveryResult.isInningsCompleted) {
        await voidUnplayedOvers(transaction, innings.id, now);
      }

      let nextBowlerId = state.bowlerId;
      if (overCompleted && !deliveryResult.isInningsCompleted) {
        const usageAfterOver = new Map(bowlingUsage);
        usageAfterOver.set(
          state.bowlerId,
          (usageAfterOver.get(state.bowlerId) ?? 0) + 1,
        );
        nextBowlerId = selectNextBowler({
          eligiblePlayers: eligibleBowlers,
          previousBowlerId: state.bowlerId,
          completedOversPerBowler: usageAfterOver,
          maxInningsOvers: match.oversPerInnings,
          rng: options.rng,
        }).id;
      }

      await transaction.innings.update({
        where: { id: innings.id },
        data: {
          totalRuns: deliveryResult.state.totalRuns,
          wickets: deliveryResult.state.wickets,
          legalBalls: deliveryResult.state.legalBalls,
          strikerId: deliveryResult.state.strikerId,
          nonStrikerId: deliveryResult.state.nonStrikerId,
          bowlerId: nextBowlerId,
          nextBatterIndex: deliveryResult.state.nextBatterIndex,
          status: deliveryResult.isInningsCompleted
            ? InningsStatus.COMPLETED
            : InningsStatus.LIVE,
        },
      });

      if (deliveryResult.isInningsCompleted) {
        if (state.inningsNumber === 1) {
          const target = deliveryResult.inningsResult?.target;
          if (target === undefined) {
            throw stateConflict("Completed first innings has no chase target");
          }

          await createSecondInnings(
            transaction,
            match,
            matchRun.id,
            innings,
            target,
            options.rng,
          );
          const firstSummary = await transaction.matchSummary.upsert({
            where: {
              matchId_type_inningsId: {
                matchId: match.id,
                type: "INNINGS_1",
                inningsId: innings.id,
              },
            },
            create: {
              matchId: match.id,
              inningsId: innings.id,
              type: "INNINGS_1",
              status: "PENDING",
              source: "DETERMINISTIC",
              asOfSequence: sequence.currentSeq,
            },
            update: { asOfSequence: sequence.currentSeq },
          });
          await transaction.summaryOutbox.upsert({
            where: { summaryId: firstSummary.id },
            create: {
              summaryId: firstSummary.id,
              matchId: match.id,
              inningsId: innings.id,
              type: "INNINGS_1",
              status: "PENDING",
            },
            update: {},
          });
        } else {
          const matchResult = deliveryResult.matchResult;
          if (!matchResult) {
            throw stateConflict("Completed second innings has no match result");
          }

          const winnerId =
            matchResult.type === "WIN_BY_RUNS"
              ? innings.bowlingTeamId
              : matchResult.type === "WIN_BY_WICKETS"
                ? innings.battingTeamId
                : null;

          await transaction.matchRun.update({
            where: { id: matchRun.id },
            data: {
              status: MatchRunStatus.COMPLETED,
              endedAt: now,
              winnerId,
            },
          });
          await transaction.matchSummary.upsert({
            where: {
              matchId_type_inningsId: {
                matchId: match.id,
                type: "INNINGS_2",
                inningsId: innings.id,
              },
            },
            create: {
              matchId: match.id,
              inningsId: innings.id,
              type: "INNINGS_2",
              status: "PENDING",
              source: "DETERMINISTIC",
              asOfSequence: sequence.currentSeq,
            },
            update: { asOfSequence: sequence.currentSeq },
          });
          const existingMatchSummary = await transaction.matchSummary.findFirst({
            where: { matchId: match.id, type: "MATCH", inningsId: null },
            select: { id: true },
          });
          const matchSummary = existingMatchSummary
            ? await transaction.matchSummary.update({
                where: { id: existingMatchSummary.id },
                data: { asOfSequence: sequence.currentSeq },
                select: { id: true },
              })
            : await transaction.matchSummary.create({
                data: {
                  matchId: match.id,
                  type: "MATCH",
                  status: "PENDING",
                  source: "DETERMINISTIC",
                  asOfSequence: sequence.currentSeq,
                },
                select: { id: true },
              });
          await transaction.summaryOutbox.upsert({
            where: { summaryId: matchSummary.id },
            create: {
              summaryId: matchSummary.id,
              matchId: match.id,
              type: "MATCH",
              status: "PENDING",
            },
            update: {},
          });
        }
      } else if (over.overNumber < match.oversPerInnings) {
        await ensureUpcomingOver(
          transaction,
          match.id,
          innings.id,
          over.overNumber + 1,
        );
      }

      const result: SimulatedDeliveryResult = {
        event: serializeDelivery(commentaryBall),
        type: "ball",
        matchId: match.id,
        matchRunId: matchRun.id,
        seq: sequence.currentSeq,
        innings: state.inningsNumber,
        over: over.overNumber,
        deliveryNumber,
        batter: { id: batter.id, name: batter.name },
        nonStriker: { id: nonStriker.id, name: nonStriker.name },
        bowler: { id: bowler.id, name: bowler.name },
        delivery: {
          outcome,
          batterRuns: deliveryResult.batterRuns,
          extraRuns: deliveryResult.extraRuns,
          totalRuns: deliveryResult.deliveryRuns,
          isLegal: deliveryResult.isLegal,
          isWicket: deliveryResult.wicketFell,
          dismissedPlayerId: deliveryResult.dismissedPlayerId ?? null,
        },
        scoreboard: {
          totalRuns: deliveryResult.state.totalRuns,
          wickets: deliveryResult.state.wickets,
          legalBalls: deliveryResult.state.legalBalls,
          overs: formatOvers(deliveryResult.state.legalBalls),
          runRate: calculateRunRate(
            deliveryResult.state.totalRuns,
            deliveryResult.state.legalBalls,
          ),
          target: state.target ?? null,
        },
        overCompleted: deliveryResult.isOverCompleted,
        inningsCompleted: deliveryResult.isInningsCompleted,
        matchCompleted: deliveryResult.isMatchCompleted,
        ...(deliveryResult.completedOverRuns === undefined
          ? {}
          : { completedOverRuns: deliveryResult.completedOverRuns }),
      };

      return result;
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
}

export async function simulateAndPublishDelivery(
  matchId: string,
  options: SimulateNextDeliveryOptions = {},
): Promise<SimulatedDeliveryResult> {
  const result = await simulateNextDelivery(matchId, options);
  // Prisma resolves $transaction only after the commit succeeds.
  await publishCommittedDelivery(result.event);
  try {
    await dispatchPendingCommentaryJobs();
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`[AI-COMMENTARY] Post-commit dispatch failed match=${result.matchId} seq=${result.seq} (${name})`);
  }
  try {
    await dispatchPendingSummaryJobs();
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`[AI-SUMMARY] Post-commit dispatch failed match=${result.matchId} seq=${result.seq} (${name})`);
  }
  if (result.overCompleted || result.inningsCompleted) {
    await publishLeaderboardUpdate(result.matchId, result.matchRunId, result.seq);
  }
  return result;
}
