import { randomUUID } from "node:crypto";
import {
  CommentaryStatus,
  ExtraType,
  InningsStatus,
  MatchRunStatus,
  MatchStatus,
  OverStatus,
} from "../../src/generated/prisma/enums.js";
import type { DeliveryOutcome } from "../../src/cricket/types.js";
import { prisma } from "../../src/config/prisma.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { afterAll, afterEach, describe, expect, it } from "vitest";

interface Fixture {
  matchId: string;
  matchRunId: string;
  inningsId: string;
  teamAId: string;
  teamBId: string;
  battingTeamId: string;
  bowlingTeamId: string;
}

interface FixtureOptions {
  maxOvers?: number;
  inningsNumber?: 1 | 2;
  target?: number;
  currentSeq?: number;
}

const fixtures: Fixture[] = [];

async function createFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const token = randomUUID().replaceAll("-", "").toUpperCase();
  const maxOvers = options.maxOvers ?? 20;
  const inningsNumber = options.inningsNumber ?? 1;
  const target = inningsNumber === 2 ? options.target ?? 7 : null;

  const fixture = await prisma.$transaction(async (transaction) => {
    const teamA = await transaction.team.create({
      data: {
        name: `Simulator Test A ${token}`,
        abbreviation: `A${token}`,
      },
      select: { id: true },
    });
    const teamB = await transaction.team.create({
      data: {
        name: `Simulator Test B ${token}`,
        abbreviation: `B${token}`,
      },
      select: { id: true },
    });

    await transaction.player.createMany({
      data: [
        ...Array.from({ length: 11 }, (_, index) => ({
          name: `A Player ${token} ${index + 1}`,
          teamId: teamA.id,
          battingOrder: index + 1,
          canBowl: index >= 5,
        })),
        ...Array.from({ length: 11 }, (_, index) => ({
          name: `B Player ${token} ${index + 1}`,
          teamId: teamB.id,
          battingOrder: index + 1,
          canBowl: index >= 5,
        })),
      ],
    });

    const [teamAPlayers, teamBPlayers] = await Promise.all([
      transaction.player.findMany({
        where: { teamId: teamA.id },
        orderBy: { battingOrder: "asc" },
        select: { id: true, battingOrder: true, canBowl: true },
      }),
      transaction.player.findMany({
        where: { teamId: teamB.id },
        orderBy: { battingOrder: "asc" },
        select: { id: true, battingOrder: true, canBowl: true },
      }),
    ]);

    const match = await transaction.match.create({
      data: {
        teamAId: teamA.id,
        teamBId: teamB.id,
        status: MatchStatus.LIVE,
        currentSeq: options.currentSeq ?? 0,
        oversPerInnings: maxOvers,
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

    const battingTeamId = inningsNumber === 1 ? teamA.id : teamB.id;
    const bowlingTeamId = inningsNumber === 1 ? teamB.id : teamA.id;
    const battingPlayers = inningsNumber === 1 ? teamAPlayers : teamBPlayers;
    const bowlingPlayers = inningsNumber === 1 ? teamBPlayers : teamAPlayers;
    const striker = battingPlayers[0];
    const nonStriker = battingPlayers[1];
    const bowler = bowlingPlayers.find((player) => player.canBowl);

    if (!striker || !nonStriker || !bowler) {
      throw new Error("Unable to create simulator fixture players");
    }

    const innings = await transaction.innings.create({
      data: {
        matchId: match.id,
        matchRunId: matchRun.id,
        inningsNumber,
        battingTeamId,
        bowlingTeamId,
        target,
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
      battingTeamId,
      bowlingTeamId,
    };
  });

  fixtures.push(fixture);
  return fixture;
}

async function deleteFixture(fixture: Fixture): Promise<void> {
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
      where: {
        teamId: { in: [fixture.teamAId, fixture.teamBId] },
      },
    });
    await transaction.team.deleteMany({
      where: { id: { in: [fixture.teamAId, fixture.teamBId] } },
    });
  });
}

async function deliver(
  matchId: string,
  outcome: DeliveryOutcome = { type: "RUNS", batterRuns: 0 },
) {
  return simulateNextDelivery(matchId, { delivery: outcome });
}

async function deliverOver(
  matchId: string,
  outcome: DeliveryOutcome = { type: "RUNS", batterRuns: 0 },
): Promise<void> {
  for (let ball = 0; ball < 6; ball += 1) {
    await deliver(matchId, outcome);
  }
}

afterEach(async () => {
  const fixturesToDelete = fixtures.splice(0);
  await Promise.all(fixturesToDelete.map(deleteFixture));
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("simulateNextDelivery", () => {
  it("persists one delivery with its committed score snapshot and sequence", async () => {
    const fixture = await createFixture();
    const result = await deliver(fixture.matchId, {
      type: "RUNS",
      batterRuns: 4,
    });
    const ball = await prisma.ball.findUniqueOrThrow({
      where: { matchId_seq: { matchId: fixture.matchId, seq: 1 } },
    });

    expect(result).toMatchObject({
      type: "ball",
      matchId: fixture.matchId,
      matchRunId: fixture.matchRunId,
      seq: 1,
      innings: 1,
      over: 1,
      deliveryNumber: 1,
      scoreboard: {
        totalRuns: 4,
        wickets: 0,
        legalBalls: 1,
        overs: "0.1",
      },
    });
    expect(ball).toMatchObject({
      seq: 1,
      deliveryNumber: 1,
      batterRuns: 4,
      extraRuns: 0,
      extraType: null,
      isLegal: true,
      scoreAfter: 4,
      wicketsAfter: 0,
      legalBallsAfter: 1,
      commentaryStatus: CommentaryStatus.PENDING,
    });
    expect(await prisma.match.findUniqueOrThrow({
      where: { id: fixture.matchId },
      select: { currentSeq: true },
    })).toEqual({ currentSeq: 1 });
  });

  it("reconstructs state from persisted rows on the next service call", async () => {
    const fixture = await createFixture();
    await deliver(fixture.matchId, { type: "RUNS", batterRuns: 1 });

    const second = await deliver(fixture.matchId, { type: "WIDE" });
    const innings = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
    });

    expect(second.seq).toBe(2);
    expect(second.deliveryNumber).toBe(2);
    expect(second.scoreboard).toMatchObject({
      totalRuns: 2,
      legalBalls: 1,
      overs: "0.1",
    });
    expect(innings).toMatchObject({ totalRuns: 2, legalBalls: 1 });
  });

  it("starts the over on its first illegal delivery and prepares the next one", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const result = await deliver(fixture.matchId, { type: "WIDE" });
    const currentOver = await prisma.over.findUniqueOrThrow({
      where: {
        inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 1 },
      },
    });
    const upcomingOver = await prisma.over.findUniqueOrThrow({
      where: {
        inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 2 },
      },
    });

    expect(result.scoreboard).toMatchObject({ totalRuns: 1, legalBalls: 0 });
    expect(currentOver).toMatchObject({
      status: OverStatus.LIVE,
      totalRuns: 1,
      legalBalls: 0,
    });
    expect(currentOver.startedAt).toBeInstanceOf(Date);
    expect(upcomingOver).toMatchObject({
      status: OverStatus.UPCOMING,
      totalRuns: 0,
      legalBalls: 0,
      startedAt: null,
    });
  });

  it("persists a no-ball and rotates strike only for odd batter runs", async () => {
    const fixture = await createFixture();
    const before = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true, nonStrikerId: true },
    });

    const result = await deliver(fixture.matchId, {
      type: "NO_BALL",
      batterRuns: 1,
    });
    const ball = await prisma.ball.findFirstOrThrow({
      where: { matchId: fixture.matchId },
    });
    const after = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true, nonStrikerId: true },
    });

    expect(ball).toMatchObject({
      batterRuns: 1,
      extraRuns: 1,
      extraType: ExtraType.NO_BALL,
      isLegal: false,
    });
    expect(result.scoreboard).toMatchObject({
      totalRuns: 2,
      legalBalls: 0,
      overs: "0.0",
    });
    expect(after).toEqual({
      strikerId: before.nonStrikerId,
      nonStrikerId: before.strikerId,
    });
  });

  it("counts illegal deliveries in delivery numbers and completed over runs", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    await deliver(fixture.matchId, { type: "WIDE" });

    let lastResult;
    for (let ball = 0; ball < 6; ball += 1) {
      lastResult = await deliver(fixture.matchId);
    }

    const over = await prisma.over.findUniqueOrThrow({
      where: {
        inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 1 },
      },
    });

    expect(lastResult?.deliveryNumber).toBe(7);
    expect(lastResult?.overCompleted).toBe(true);
    expect(lastResult?.completedOverRuns).toBe(1);
    expect(over).toMatchObject({
      status: OverStatus.COMPLETED,
      totalRuns: 1,
      legalBalls: 6,
    });
    expect(over.completedAt).toBeInstanceOf(Date);
  });

  it("rotates strike on a single", async () => {
    const fixture = await createFixture();
    const before = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true, nonStrikerId: true },
    });

    await deliver(fixture.matchId, { type: "RUNS", batterRuns: 1 });

    const after = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true, nonStrikerId: true },
    });
    expect(after).toEqual({
      strikerId: before.nonStrikerId,
      nonStrikerId: before.strikerId,
    });
  });

  it("records a wicket and brings in the next batter", async () => {
    const fixture = await createFixture();
    const before = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true },
    });

    const result = await deliver(fixture.matchId, { type: "WICKET" });
    const innings = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { strikerId: true, wickets: true, nextBatterIndex: true },
    });

    expect(result.delivery).toMatchObject({
      isWicket: true,
      dismissedPlayerId: before.strikerId,
    });
    expect(innings).toMatchObject({ wickets: 1, nextBatterIndex: 3 });
    expect(innings.strikerId).not.toBe(before.strikerId);
  });

  it("selects a different bowler after a completed over", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const firstInnings = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { bowlerId: true },
    });

    await deliverOver(fixture.matchId);

    const nextInningsState = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
      select: { bowlerId: true },
    });
    const nextOver = await prisma.over.findUniqueOrThrow({
      where: {
        inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 2 },
      },
    });

    expect(nextInningsState.bowlerId).not.toBe(firstInnings.bowlerId);
    expect(nextOver.status).toBe(OverStatus.UPCOMING);
    expect(nextOver.startedAt).toBeNull();
  });

  it("ends at ten wickets and preserves a terminal partial over", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    let finalResult;

    for (let wicket = 0; wicket < 10; wicket += 1) {
      finalResult = await deliver(fixture.matchId, { type: "WICKET" });
    }

    const firstInnings = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
    });
    const finalOver = await prisma.over.findUniqueOrThrow({
      where: {
        inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 2 },
      },
    });

    expect(finalResult?.inningsCompleted).toBe(true);
    expect(firstInnings).toMatchObject({
      status: InningsStatus.COMPLETED,
      wickets: 10,
      nextBatterIndex: 11,
      strikerId: null,
    });
    expect(finalOver).toMatchObject({
      status: OverStatus.COMPLETED,
      legalBalls: 4,
      totalRuns: 0,
    });
    expect(finalOver.completedAt).toBeInstanceOf(Date);
  });

  it("completes a custom one-over innings and sets the second-innings target", async () => {
    const fixture = await createFixture({ maxOvers: 1 });
    let finalResult;

    for (let ball = 0; ball < 6; ball += 1) {
      finalResult = await deliver(fixture.matchId, {
        type: "RUNS",
        batterRuns: 1,
      });
    }

    const secondInnings = await prisma.innings.findUniqueOrThrow({
      where: {
        matchRunId_inningsNumber: {
          matchRunId: fixture.matchRunId,
          inningsNumber: 2,
        },
      },
    });

    expect(finalResult).toMatchObject({
      innings: 1,
      inningsCompleted: true,
      matchCompleted: false,
      scoreboard: { totalRuns: 6, legalBalls: 6, overs: "1.0" },
    });
    expect(secondInnings).toMatchObject({
      battingTeamId: fixture.teamBId,
      bowlingTeamId: fixture.teamAId,
      totalRuns: 0,
      target: 7,
      status: InningsStatus.LIVE,
    });
    expect(
      await prisma.over.count({
        where: { inningsId: fixture.inningsId, overNumber: { gt: 1 } },
      }),
    ).toBe(0);
  });

  it("completes a T20 innings after at most 120 legal deliveries", async () => {
    const fixture = await createFixture({ maxOvers: 20 });
    let finalResult;

    for (let ball = 0; ball < 120; ball += 1) {
      finalResult = await deliver(fixture.matchId);
    }

    const [innings, overs, balls] = await Promise.all([
      prisma.innings.findUniqueOrThrow({ where: { id: fixture.inningsId } }),
      prisma.over.findMany({
        where: { inningsId: fixture.inningsId },
        orderBy: { overNumber: "asc" },
        include: { balls: { select: { bowlerId: true } } },
      }),
      prisma.ball.findMany({
        where: { matchId: fixture.matchId },
        orderBy: { seq: "asc" },
      }),
    ]);
    const bowlerIds = overs.map((over) => {
      const uniqueBowlers = new Set(over.balls.map((ball) => ball.bowlerId));
      expect(uniqueBowlers.size).toBe(1);
      return [...uniqueBowlers][0];
    });
    const oversPerBowler = new Map<string, number>();

    for (const bowlerId of bowlerIds) {
      if (bowlerId) {
        oversPerBowler.set(
          bowlerId,
          (oversPerBowler.get(bowlerId) ?? 0) + 1,
        );
      }
    }

    expect(finalResult?.inningsCompleted).toBe(true);
    expect(innings).toMatchObject({
      legalBalls: 120,
      wickets: 0,
      status: InningsStatus.COMPLETED,
    });
    expect(balls).toHaveLength(120);
    expect(balls.every((ball) => ball.isLegal)).toBe(true);
    expect(balls.map((ball) => ball.seq)).toEqual(
      Array.from({ length: 120 }, (_, index) => index + 1),
    );
    expect(overs).toHaveLength(20);
    expect(overs.every((over) => over.status === OverStatus.COMPLETED)).toBe(true);
    expect(
      bowlerIds.slice(1).every((bowlerId, index) => bowlerId !== bowlerIds[index]),
    ).toBe(true);
    expect([...oversPerBowler.values()].every((count) => count <= 4)).toBe(true);
  }, 60_000);

  it.each([
    ["boundary", 4, { type: "RUNS", batterRuns: 4 }, 4, 1],
    ["wide", 1, { type: "WIDE" }, 1, 0],
    ["no-ball", 1, { type: "NO_BALL", batterRuns: 0 }, 1, 0],
  ] satisfies Array<[string, number, DeliveryOutcome, number, number]>)(
    "completes a chase by %s",
    async (_name, target, outcome, expectedRuns, expectedLegalBalls) => {
      const fixture = await createFixture({
        inningsNumber: 2,
        target,
        maxOvers: 2,
      });

      const result = await deliver(fixture.matchId, outcome);
      const matchRun = await prisma.matchRun.findUniqueOrThrow({
        where: { id: fixture.matchRunId },
      });
      const innings = await prisma.innings.findUniqueOrThrow({
        where: { id: fixture.inningsId },
      });

      expect(result).toMatchObject({
        inningsCompleted: true,
        matchCompleted: true,
        scoreboard: {
          totalRuns: expectedRuns,
          legalBalls: expectedLegalBalls,
        },
      });
      expect(matchRun).toMatchObject({
        status: MatchRunStatus.COMPLETED,
        winnerId: fixture.teamBId,
      });
      expect(innings.status).toBe(InningsStatus.COMPLETED);
      await expect(deliver(fixture.matchId)).rejects.toMatchObject({
        statusCode: 409,
      });
    },
  );

  it("records a chasing loss by runs", async () => {
    const fixture = await createFixture({
      inningsNumber: 2,
      target: 7,
      maxOvers: 1,
    });

    for (let ball = 0; ball < 5; ball += 1) {
      await deliver(fixture.matchId);
    }
    const result = await deliver(fixture.matchId);
    const matchRun = await prisma.matchRun.findUniqueOrThrow({
      where: { id: fixture.matchRunId },
    });

    expect(result.matchCompleted).toBe(true);
    expect(matchRun).toMatchObject({
      status: MatchRunStatus.COMPLETED,
      winnerId: fixture.teamAId,
    });
  });

  it("records a tie with no winner", async () => {
    const fixture = await createFixture({
      inningsNumber: 2,
      target: 1,
      maxOvers: 1,
    });

    await deliverOver(fixture.matchId);

    const matchRun = await prisma.matchRun.findUniqueOrThrow({
      where: { id: fixture.matchRunId },
    });
    expect(matchRun).toMatchObject({
      status: MatchRunStatus.COMPLETED,
      winnerId: null,
    });
  });

  it("returns a clear conflict for incomplete persisted state", async () => {
    const fixture = await createFixture();
    await prisma.innings.update({
      where: { id: fixture.inningsId },
      data: { bowlerId: null },
    });

    await expect(deliver(fixture.matchId)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("no selected bowler"),
    });
  });

  it("returns 404 for a missing match", async () => {
    await expect(deliver(`missing-${randomUUID()}`)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("serializes concurrent deliveries without losing scores or sequences", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        deliver(fixture.matchId, { type: "RUNS", batterRuns: 1 }),
      ),
    );
    const [match, innings, balls, overs] = await Promise.all([
      prisma.match.findUniqueOrThrow({
        where: { id: fixture.matchId },
        select: { currentSeq: true },
      }),
      prisma.innings.findUniqueOrThrow({ where: { id: fixture.inningsId } }),
      prisma.ball.findMany({
        where: { matchId: fixture.matchId },
        orderBy: { seq: "asc" },
      }),
      prisma.over.findMany({ where: { matchId: fixture.matchId } }),
    ]);

    expect(results.map((result) => result.seq).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    expect(match.currentSeq).toBe(6);
    expect(innings).toMatchObject({ totalRuns: 6, legalBalls: 6 });
    expect(balls.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(balls.reduce((sum, ball) => sum + ball.batterRuns + ball.extraRuns, 0))
      .toBe(innings.totalRuns);
    expect(overs.filter((over) => over.overNumber === 1)).toHaveLength(1);
  });

  it("rolls back sequence and all state when ball insertion fails", async () => {
    const fixture = await createFixture({ currentSeq: 17 });

    await prisma.$executeRaw`
      CREATE TABLE IF NOT EXISTS "SimulatorTestFailureTargets" (
        "matchId" text PRIMARY KEY
      )
    `;
    await prisma.$executeRaw`
      DROP TRIGGER IF EXISTS "krikbuzz_test_fail_ball_insert" ON "Ball"
    `;
    await prisma.$executeRaw`
      CREATE OR REPLACE FUNCTION "krikbuzz_test_fail_ball_insert"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM "SimulatorTestFailureTargets"
          WHERE "matchId" = NEW."matchId"
        ) THEN
          RAISE EXCEPTION 'controlled test failure';
        END IF;
        RETURN NEW;
      END;
      $$
    `;
    await prisma.$executeRaw`
      CREATE TRIGGER "krikbuzz_test_fail_ball_insert"
      BEFORE INSERT ON "Ball"
      FOR EACH ROW
      EXECUTE FUNCTION "krikbuzz_test_fail_ball_insert"()
    `;
    await prisma.$executeRaw`
      INSERT INTO "SimulatorTestFailureTargets" ("matchId")
      VALUES (${fixture.matchId})
    `;

    try {
      await expect(
        deliver(fixture.matchId, { type: "RUNS", batterRuns: 1 }),
      ).rejects.toThrow();
    } finally {
      await prisma.$executeRaw`
        DROP TRIGGER IF EXISTS "krikbuzz_test_fail_ball_insert" ON "Ball"
      `;
      await prisma.$executeRaw`
        DROP FUNCTION IF EXISTS "krikbuzz_test_fail_ball_insert"()
      `;
      await prisma.$executeRaw`
        DELETE FROM "SimulatorTestFailureTargets"
        WHERE "matchId" = ${fixture.matchId}
      `;
      await prisma.$executeRaw`
        DROP TABLE IF EXISTS "SimulatorTestFailureTargets"
      `;
    }

    const [match, innings, over, ballCount] = await Promise.all([
      prisma.match.findUniqueOrThrow({
        where: { id: fixture.matchId },
        select: { currentSeq: true },
      }),
      prisma.innings.findUniqueOrThrow({ where: { id: fixture.inningsId } }),
      prisma.over.findUniqueOrThrow({
        where: {
          inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 1 },
        },
      }),
      prisma.ball.count({ where: { matchId: fixture.matchId } }),
    ]);

    expect(match.currentSeq).toBe(17);
    expect(innings).toMatchObject({
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
    });
    expect(over).toMatchObject({
      status: OverStatus.UPCOMING,
      totalRuns: 0,
      legalBalls: 0,
      startedAt: null,
    });
    expect(ballCount).toBe(0);
  });
});
