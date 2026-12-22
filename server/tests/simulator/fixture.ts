import { randomUUID } from "node:crypto";
import {
  CommentaryStatus,
  InningsStatus,
  MatchRunStatus,
  MatchStatus,
  OverStatus,
} from "../../src/generated/prisma/enums.js";
import { prisma } from "../../src/config/prisma.js";

export interface SimulatorFixture {
  matchId: string;
  matchRunId: string;
  inningsId: string;
  teamAId: string;
  teamBId: string;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  currentSeq: number;
}

export interface SimulatorFixtureOptions {
  maxOvers?: number;
  currentSeq?: number;
  matchId?: string;
}

export async function createSimulatorFixture(
  options: SimulatorFixtureOptions = {},
): Promise<SimulatorFixture> {
  const token = randomUUID().replaceAll("-", "").toUpperCase();
  const currentSeq = options.currentSeq ?? 0;
  const fixture = await prisma.$transaction(async (transaction) => {
    const teamA = await transaction.team.create({
      data: {
        name: `Lifecycle Test A ${token}`,
        abbreviation: `LA${token}`,
      },
      select: { id: true },
    });
    const teamB = await transaction.team.create({
      data: {
        name: `Lifecycle Test B ${token}`,
        abbreviation: `LB${token}`,
      },
      select: { id: true },
    });

    await transaction.player.createMany({
      data: [
        ...Array.from({ length: 11 }, (_, index) => ({
          name: `Lifecycle A ${token} ${index + 1}`,
          teamId: teamA.id,
          battingOrder: index + 1,
          canBowl: index >= 5,
        })),
        ...Array.from({ length: 11 }, (_, index) => ({
          name: `Lifecycle B ${token} ${index + 1}`,
          teamId: teamB.id,
          battingOrder: index + 1,
          canBowl: index >= 5,
        })),
      ],
    });

    const [batters, bowler] = await Promise.all([
      transaction.player.findMany({
        where: { teamId: teamA.id },
        orderBy: { battingOrder: "asc" },
        take: 2,
        select: { id: true, battingOrder: true },
      }),
      transaction.player.findFirst({
        where: { teamId: teamB.id, canBowl: true },
        orderBy: { battingOrder: "asc" },
        select: { id: true },
      }),
    ]);

    const striker = batters[0];
    const nonStriker = batters[1];
    if (!striker || !nonStriker || !bowler) {
      throw new Error("Unable to create simulator fixture players");
    }

    const match = await transaction.match.create({
      data: {
        ...(options.matchId ? { id: options.matchId } : {}),
        teamAId: teamA.id,
        teamBId: teamB.id,
        status: MatchStatus.LIVE,
        currentSeq,
        oversPerInnings: options.maxOvers ?? 20,
      },
      select: { id: true },
    });
    const matchRun = await transaction.matchRun.create({
      data: {
        matchId: match.id,
        runNumber: 1,
        status: MatchRunStatus.LIVE,
      },
      select: { id: true },
    });
    const innings = await transaction.innings.create({
      data: {
        matchId: match.id,
        matchRunId: matchRun.id,
        inningsNumber: 1,
        battingTeamId: teamA.id,
        bowlingTeamId: teamB.id,
        strikerId: striker.id,
        nonStrikerId: nonStriker.id,
        bowlerId: bowler.id,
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

    return {
      matchId: match.id,
      matchRunId: matchRun.id,
      inningsId: innings.id,
      teamAId: teamA.id,
      teamBId: teamB.id,
      strikerId: striker.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      currentSeq,
    };
  });

  return fixture;
}

export async function completeFirstRunWithHistoricalBall(
  fixture: SimulatorFixture,
): Promise<number> {
  const seq = fixture.currentSeq + 1;
  const now = new Date();

  await prisma.$transaction(async (transaction) => {
    await transaction.match.update({
      where: { id: fixture.matchId },
      data: { currentSeq: seq },
    });
    await transaction.ball.create({
      data: {
        matchId: fixture.matchId,
        overId: (
          await transaction.over.findUniqueOrThrow({
            where: {
              inningsId_overNumber: {
                inningsId: fixture.inningsId,
                overNumber: 1,
              },
            },
            select: { id: true },
          })
        ).id,
        seq,
        deliveryNumber: 1,
        batterId: fixture.strikerId,
        nonStrikerId: fixture.nonStrikerId,
        bowlerId: fixture.bowlerId,
        batterRuns: 2,
        extraRuns: 0,
        isLegal: true,
        isWicket: false,
        scoreAfter: 2,
        wicketsAfter: 0,
        legalBallsAfter: 1,
        commentaryStatus: CommentaryStatus.PENDING,
      },
    });
    await transaction.innings.update({
      where: { id: fixture.inningsId },
      data: {
        totalRuns: 2,
        legalBalls: 1,
        status: InningsStatus.COMPLETED,
      },
    });
    await transaction.over.update({
      where: {
        inningsId_overNumber: {
          inningsId: fixture.inningsId,
          overNumber: 1,
        },
      },
      data: {
        totalRuns: 2,
        legalBalls: 1,
        status: OverStatus.COMPLETED,
        startedAt: now,
        completedAt: now,
      },
    });
    await transaction.matchRun.update({
      where: { id: fixture.matchRunId },
      data: {
        status: MatchRunStatus.COMPLETED,
        endedAt: now,
      },
    });
  });

  return seq;
}

export async function deleteSimulatorFixture(
  fixture: SimulatorFixture,
): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const overs = await transaction.over.findMany({
      where: { matchId: fixture.matchId },
      select: { id: true },
    });

    await transaction.ball.deleteMany({ where: { matchId: fixture.matchId } });
    await transaction.prediction.deleteMany({
      where: { overId: { in: overs.map((over) => over.id) } },
    });
    await transaction.chatMessage.deleteMany({
      where: { matchId: fixture.matchId },
    });
    await transaction.over.deleteMany({ where: { matchId: fixture.matchId } });
    await transaction.innings.deleteMany({
      where: { matchId: fixture.matchId },
    });
    await transaction.matchRun.deleteMany({
      where: { matchId: fixture.matchId },
    });
    await transaction.match.delete({ where: { id: fixture.matchId } });
    await transaction.player.deleteMany({
      where: { teamId: { in: [fixture.teamAId, fixture.teamBId] } },
    });
    await transaction.team.deleteMany({
      where: { id: { in: [fixture.teamAId, fixture.teamBId] } },
    });
  });
}
