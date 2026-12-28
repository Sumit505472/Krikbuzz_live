import { ExtraType } from "../generated/prisma/enums.js";
import { Prisma } from "../generated/prisma/client.js";
import {
  calculateRunRate,
  formatOvers,
} from "../cricket/rules.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";

const REPEATABLE_READ = Prisma.TransactionIsolationLevel.RepeatableRead;

export async function getCurrentScorecard(matchId: string, matchRunId?: string, includeWickets = false) {
  return prisma.$transaction(
    async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          currentSeq: true,
          matchRuns: {
            where: { id: matchRunId },
            orderBy: { runNumber: "desc" },
            take: 1,
            select: { id: true },
          },
        },
      });

      if (!match) {
        throw new AppError("Match not found", 404);
      }

      const currentRun = match.matchRuns[0];
      if (!currentRun) {
        return {
          matchId,
          matchRunId: null,
          ballsFacedConvention:
            "Wides are excluded; no-balls count as balls faced and batter runs are credited.",
          innings: [],
        };
      }

      const innings = await transaction.innings.findMany({
        where: { matchRunId: currentRun.id },
        orderBy: { inningsNumber: "asc" },
        select: {
          id: true,
          inningsNumber: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
          target: true,
          battingTeam: {
            select: {
              id: true,
              name: true,
              abbreviation: true,
              players: {
                orderBy: { battingOrder: "asc" },
                select: { id: true, name: true, battingOrder: true },
              },
            },
          },
          bowlingTeam: {
            select: {
              id: true,
              name: true,
              abbreviation: true,
              players: {
                where: { canBowl: true },
                orderBy: { battingOrder: "asc" },
                select: { id: true, name: true, battingOrder: true },
              },
            },
          },
          overs: {
            select: { id: true },
          },
        },
      });
      const overToInnings = new Map<string, string>();
      const allOverIds: string[] = [];

      for (const inning of innings) {
        for (const over of inning.overs) {
          overToInnings.set(over.id, inning.id);
          allOverIds.push(over.id);
        }
      }

      const balls =
        allOverIds.length > 0
          ? await transaction.ball.findMany({
              where: { overId: { in: allOverIds } },
              orderBy: { seq: "asc" },
              select: {
                overId: true,
                seq: true,
                scoreAfter: true,
                wicketsAfter: true,
                legalBallsAfter: true,
                batterId: true,
                nonStrikerId: true,
                bowlerId: true,
                batterRuns: true,
                extraRuns: true,
                extraType: true,
                isLegal: true,
                isWicket: true,
                dismissedPlayerId: true,
              },
            })
          : [];
      const ballsByInnings = new Map<
        string,
        typeof balls
      >();

      for (const ball of balls) {
        const inningsId = overToInnings.get(ball.overId);
        if (!inningsId) {
          throw new AppError("Scorecard delivery has no owning innings", 500);
        }

        const inningBalls = ballsByInnings.get(inningsId) ?? [];
        inningBalls.push(ball);
        ballsByInnings.set(inningsId, inningBalls);
      }

      return {
        matchId,
        matchRunId: currentRun.id,
        // Reuse the scorecard's run-scoped read. Offline clients never need
        // an unbounded /balls replay to reconstruct the fall of wickets.
        ...(includeWickets && {
          asOfSequence: match.currentSeq,
          wickets: innings.flatMap(inning => (ballsByInnings.get(inning.id) ?? [])
            .filter(ball => ball.isWicket)
            .map(ball => {
              const dismissed = inning.battingTeam.players.find(
                player => player.id === (ball.dismissedPlayerId ?? ball.batterId),
              );
              if (!dismissed) throw new AppError("Dismissed player missing from batting team", 500);
              return {
                innings: inning.inningsNumber, seq: ball.seq, name: dismissed.name,
                runs: ball.scoreAfter, number: ball.wicketsAfter, overs: formatOvers(ball.legalBallsAfter),
              };
            })),
        }),
        ballsFacedConvention:
          "Wides are excluded; no-balls count as balls faced and batter runs are credited.",
        innings: innings.map((inning) => {
          const inningBalls = ballsByInnings.get(inning.id) ?? [];
          const batting = new Map(
            inning.battingTeam.players.map((player) => [
              player.id,
              {
                playerId: player.id,
                name: player.name,
                runs: 0,
                ballsFaced: 0,
                fours: 0,
                sixes: 0,
                dismissed: false,
                appeared: false,
              },
            ]),
          );
          const bowling = new Map(
            inning.bowlingTeam.players.map((player) => [
              player.id,
              {
                playerId: player.id,
                name: player.name,
                legalBalls: 0,
                runsConceded: 0,
                wickets: 0,
                appeared: false,
              },
            ]),
          );

          for (const ball of inningBalls) {
            const batter = batting.get(ball.batterId);
            if (batter) {
              batter.appeared = true;
              batter.runs += ball.batterRuns;
              if (ball.extraType !== ExtraType.WIDE) {
                batter.ballsFaced += 1;
              }
              batter.fours += Number(ball.batterRuns === 4);
              batter.sixes += Number(ball.batterRuns === 6);
            }

            const nonStriker = batting.get(ball.nonStrikerId);
            if (nonStriker) {
              nonStriker.appeared = true;
            }

            if (ball.dismissedPlayerId) {
              const dismissed = batting.get(ball.dismissedPlayerId);
              if (dismissed) {
                dismissed.dismissed = true;
                dismissed.appeared = true;
              }
            }

            const bowler = bowling.get(ball.bowlerId);
            if (bowler) {
              bowler.appeared = true;
              bowler.runsConceded += ball.batterRuns + ball.extraRuns;
              bowler.legalBalls += Number(ball.isLegal);
              bowler.wickets += Number(ball.isWicket);
            }
          }

          const totalRuns = inningBalls.reduce(
            (total, ball) => total + ball.batterRuns + ball.extraRuns,
            0,
          );
          const wickets = inningBalls.reduce(
            (total, ball) => total + Number(ball.isWicket),
            0,
          );
          const legalBalls = inningBalls.reduce(
            (total, ball) => total + Number(ball.isLegal),
            0,
          );
          const extras = {
            total: inningBalls.reduce(
              (total, ball) => total + ball.extraRuns,
              0,
            ),
            wides: inningBalls.reduce(
              (total, ball) =>
                total +
                (ball.extraType === ExtraType.WIDE ? ball.extraRuns : 0),
              0,
            ),
            noBalls: inningBalls.reduce(
              (total, ball) =>
                total +
                (ball.extraType === ExtraType.NO_BALL ? ball.extraRuns : 0),
              0,
            ),
          };

          return {
            inningsNumber: inning.inningsNumber,
            battingTeam: {
              id: inning.battingTeam.id,
              name: inning.battingTeam.name,
              abbreviation: inning.battingTeam.abbreviation,
            },
            bowlingTeam: {
              id: inning.bowlingTeam.id,
              name: inning.bowlingTeam.name,
              abbreviation: inning.bowlingTeam.abbreviation,
            },
            batting: inning.battingTeam.players.map((player) => {
              const stats = batting.get(player.id);
              const runs = stats?.runs ?? 0;
              const ballsFaced = stats?.ballsFaced ?? 0;

              return {
                playerId: player.id,
                name: player.name,
                runs,
                ballsFaced,
                fours: stats?.fours ?? 0,
                sixes: stats?.sixes ?? 0,
                strikeRate:
                  ballsFaced === 0 ? 0 : (runs * 100) / ballsFaced,
                dismissalStatus: stats?.dismissed
                  ? "out"
                  : stats?.appeared
                    ? "not_out"
                    : "did_not_bat",
              };
            }),
            bowling: inning.bowlingTeam.players
              .map((player) => {
                const stats = bowling.get(player.id);
                const legalBalls = stats?.legalBalls ?? 0;
                const runsConceded = stats?.runsConceded ?? 0;

                return {
                  playerId: player.id,
                  name: player.name,
                  legalBalls,
                  overs: formatOvers(legalBalls),
                  runsConceded,
                  wickets: stats?.wickets ?? 0,
                  economyRate:
                    legalBalls === 0
                      ? 0
                      : (runsConceded * 6) / legalBalls,
                  appeared: stats?.appeared ?? false,
                };
              })
              .filter((player) => player.appeared)
              .map(({ appeared: _appeared, ...player }) => player),
            summary: {
              totalRuns,
              wickets,
              legalBalls,
              extras,
              overs: formatOvers(legalBalls),
              runRate: calculateRunRate(totalRuns, legalBalls),
              target: inning.target,
            },
          };
        }),
      };
    },
    { isolationLevel: REPEATABLE_READ },
  );
}
