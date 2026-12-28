import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  CommentaryStatus,
  ExtraType,
  InningsStatus,
  MatchRunStatus,
  OverStatus,
  UserRole,
} from "../../src/generated/prisma/enums.js";
import app from "../../src/app.js";
import { closePublisher } from "../../src/realtime/publisher.js";
import { prisma } from "../../src/config/prisma.js";
import type { DeliveryOutcome } from "../../src/cricket/types.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import {
  completeFirstRunWithHistoricalBall,
  createSimulatorFixture,
  deleteSimulatorFixture,
  type SimulatorFixture,
} from "../simulator/fixture.js";
import { generateToken } from "../../src/utils/jwt.js";
import { afterAll, afterEach, describe, expect, it } from "vitest";

const fixtures: SimulatorFixture[] = [];
const userIds: string[] = [];

async function createFixture(
  options: Parameters<typeof createSimulatorFixture>[0] = {},
): Promise<SimulatorFixture> {
  const fixture = await createSimulatorFixture(options);
  fixtures.push(fixture);
  return fixture;
}

async function createAccount(role: UserRole): Promise<string> {
  const email = `match-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      name: "Match API test user",
      email,
      passwordHash: "unused-test-hash",
      role,
    },
    select: { id: true },
  });
  userIds.push(user.id);
  return generateToken(user.id);
}

async function getOverId(fixture: SimulatorFixture): Promise<string> {
  const over = await prisma.over.findUniqueOrThrow({
    where: {
      inningsId_overNumber: {
        inningsId: fixture.inningsId,
        overNumber: 1,
      },
    },
    select: { id: true },
  });
  return over.id;
}

async function storeBall(
  fixture: SimulatorFixture,
  values: {
    seq: number;
    deliveryNumber: number;
    batterRuns?: number;
    extraRuns?: number;
    extraType?: ExtraType | null;
    isLegal?: boolean;
    isWicket?: boolean;
    dismissedPlayerId?: string | null;
    scoreAfter?: number;
    wicketsAfter?: number;
    legalBallsAfter?: number;
    overId?: string;
  },
) {
  return prisma.ball.create({
    data: {
      matchId: fixture.matchId,
      overId: values.overId ?? (await getOverId(fixture)),
      seq: values.seq,
      deliveryNumber: values.deliveryNumber,
      batterId: fixture.strikerId,
      nonStrikerId: fixture.nonStrikerId,
      bowlerId: fixture.bowlerId,
      batterRuns: values.batterRuns ?? 0,
      extraRuns: values.extraRuns ?? 0,
      extraType: values.extraType ?? null,
      isLegal: values.isLegal ?? true,
      isWicket: values.isWicket ?? false,
      dismissedPlayerId: values.dismissedPlayerId ?? null,
      scoreAfter: values.scoreAfter ?? 0,
      wicketsAfter: values.wicketsAfter ?? 0,
      legalBallsAfter: values.legalBallsAfter ?? 0,
      commentaryStatus: CommentaryStatus.PENDING,
    },
  });
}

async function deliver(
  fixture: SimulatorFixture,
  outcome: DeliveryOutcome,
) {
  return simulateNextDelivery(fixture.matchId, { delivery: outcome });
}

async function prepareSecondInnings(
  fixture: SimulatorFixture,
  target: number,
): Promise<void> {
  const [strikers, bowler] = await Promise.all([
    prisma.player.findMany({
      where: { teamId: fixture.teamBId },
      orderBy: { battingOrder: "asc" },
      take: 2,
      select: { id: true },
    }),
    prisma.player.findFirstOrThrow({
      where: { teamId: fixture.teamAId, canBowl: true },
      orderBy: { battingOrder: "asc" },
      select: { id: true },
    }),
  ]);
  const striker = strikers[0];
  const nonStriker = strikers[1];
  if (!striker || !nonStriker) {
    throw new Error("Second-innings fixture has no opening batters");
  }

  await prisma.innings.update({
    where: { id: fixture.inningsId },
    data: { status: InningsStatus.COMPLETED },
  });
  const innings = await prisma.innings.create({
    data: {
      matchId: fixture.matchId,
      matchRunId: fixture.matchRunId,
      inningsNumber: 2,
      battingTeamId: fixture.teamBId,
      bowlingTeamId: fixture.teamAId,
      target,
      strikerId: striker.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      nextBatterIndex: 2,
      status: InningsStatus.LIVE,
    },
    select: { id: true },
  });
  await prisma.over.create({
    data: {
      matchId: fixture.matchId,
      inningsId: innings.id,
      overNumber: 1,
      status: OverStatus.UPCOMING,
    },
  });
}

afterEach(async () => {
  const fixturesToDelete = fixtures.splice(0);
  const usersToDelete = userIds.splice(0);
  await Promise.all(fixturesToDelete.map(deleteSimulatorFixture));
  if (usersToDelete.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: usersToDelete } } });
  }
});

afterAll(async () => {
  await Promise.all([closePublisher(), prisma.$disconnect()]);
});

describe("match REST API", () => {
  it("includes the demo match in available matches and serves its details", async () => {
    const existingDemo = await prisma.match.findUnique({
      where: { id: "demo" },
      select: { id: true },
    });
    if (!existingDemo) {
      await createFixture({ matchId: "demo" });
    }

    const [matchesResponse, detailsResponse] = await Promise.all([
      request(app).get("/api/matches"),
      request(app).get("/api/matches/demo"),
    ]);

    expect(matchesResponse.status).toBe(200);
    expect(
      matchesResponse.body.matches.some(
        (match: { id: string }) => match.id === "demo",
      ),
    ).toBe(true);
    expect(detailsResponse.status).toBe(200);
    expect(detailsResponse.body.match.id).toBe("demo");
  });

  it("lists available matches with a current scoreboard", async () => {
    const fixture = await createFixture();

    const response = await request(app).get("/api/matches");

    expect(response.status).toBe(200);
    const listedMatch = response.body.matches.find(
      (match: { id: string }) => match.id === fixture.matchId,
    );
    expect(listedMatch).toMatchObject({
      id: fixture.matchId,
      status: "live",
      currentMatchRunId: fixture.matchRunId,
      inningsNumber: 1,
      score: {
        totalRuns: 0,
        wickets: 0,
        overs: "0.0",
        runRate: 0,
      },
      currentSeq: 0,
    });
    expect(listedMatch.teamA).toHaveProperty("abbreviation");
    expect(listedMatch.teamB).toHaveProperty("name");
  });

  it("returns a consistent match snapshot and reports a missing match", async () => {
    const fixture = await createFixture();
    await deliver(fixture, { type: "WIDE" });
    await deliver(fixture, { type: "WICKET" });

    const response = await request(app).get(`/api/matches/${fixture.matchId}`);
    const missing = await request(app).get("/api/matches/unknown-match");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      currentMatchRunId: fixture.matchRunId,
      currentSeq: 2,
      currentInnings: {
        totalRuns: 1,
        wickets: 1,
        legalBalls: 1,
        overs: "0.1",
        currentOver: {
          totalRuns: 1,
          legalBalls: 1,
          deliveryCount: 2,
        },
      },
    });
    expect(response.body.last12Deliveries.map(
      (ball: { seq: number }) => ball.seq,
    )).toEqual([1, 2]);
    expect(missing.status).toBe(404);
  });

  it("calculates chase progress from the second innings target", async () => {
    const fixture = await createFixture();
    await prepareSecondInnings(fixture, 11);
    await deliver(fixture, { type: "RUNS", batterRuns: 1 });

    const response = await request(app).get(`/api/matches/${fixture.matchId}`);

    expect(response.status).toBe(200);
    expect(response.body.currentInnings).toMatchObject({
      inningsNumber: 2,
      totalRuns: 1,
      target: 11,
      remainingRuns: 10,
      remainingLegalDeliveries: 119,
      requiredRunRate: expect.closeTo(60 / 119),
    });
  });
});

describe("current run history", () => {
  it("bounds the snapshot and pages backwards without crossing a run boundary", async () => {
    const fixture = await createFixture();
    const path = `/api/matches/${fixture.matchId}`;
    await completeFirstRunWithHistoricalBall(fixture);
    const run = await ensureActiveMatchRun(fixture.matchId);
    const empty = await request(app).get(path).expect(200);
    expect(empty.body).toMatchObject({ currentSeq: 1, currentMatchRunId: run.id, last12Deliveries: [] });
    for (let i = 0; i < 34; i++) await deliver(fixture, { type: "RUNS", batterRuns: 1 });
    const head = await request(app).get(path).expect(200);
    const page = (before: number, runId = run.id) =>
      request(app).get(path + "/commentary").query({ runId, before });
    const recent = await page(24).expect(200);
    const first = await page(4).expect(200);
    expect(head.body.last12Deliveries).toHaveLength(12);
    expect(recent.body.balls).toHaveLength(20);
    expect(recent.body.hasMore).toBe(true);
    expect(first.body.hasMore).toBe(false);
    const all = [...first.body.balls, ...recent.body.balls, ...head.body.last12Deliveries];
    expect(all.map(b => b.seq)).toEqual(Array.from({ length: 34 }, (_, i) => i + 2));
    expect(all.every(b => b.matchRunId === run.id)).toBe(true);
    await page(24, fixture.matchRunId).expect(409);
    await page(-1).expect(400);
    await request(app).get(path + "/commentary?before=4").expect(400);
  });

  it("returns fall of wickets at the scorecard boundary only when requested", async () => {
    const fixture = await createFixture();
    const path = `/api/matches/${fixture.matchId}/scorecard`;
    const wicket = await deliver(fixture, { type: "WICKET" });
    const regular = await request(app).get(path).expect(200);
    expect(regular.body).not.toHaveProperty("wickets");
    const extended = await request(app).get(path + "?includeWickets=true").expect(200);
    expect(extended.body).toEqual({
      ...regular.body, asOfSequence: 1,
      wickets: [{ innings: 1, seq: 1, name: wicket.batter.name, number: 1, runs: 0, overs: "0.1" }],
    });
  });
});

describe("GET /api/matches/:id/balls", () => {
  it("returns an empty replay by default and wraps all results in balls", async () => {
    const fixture = await createFixture();
    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/balls`,
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ balls: [] });
  });

  it("returns ascending balls strictly after since through currentSeq", async () => {
    const fixture = await createFixture({ currentSeq: 7 });
    await storeBall(fixture, {
      seq: 3,
      deliveryNumber: 1,
      batterRuns: 1,
      scoreAfter: 1,
      legalBallsAfter: 1,
    });
    await storeBall(fixture, {
      seq: 5,
      deliveryNumber: 2,
      batterRuns: 2,
      scoreAfter: 3,
      legalBallsAfter: 2,
    });
    await storeBall(fixture, {
      seq: 7,
      deliveryNumber: 3,
      batterRuns: 4,
      scoreAfter: 7,
      legalBallsAfter: 3,
    });

    const replay = await request(app).get(
      `/api/matches/${fixture.matchId}/balls?since=5`,
    );
    const beyondBoundary = await request(app).get(
      `/api/matches/${fixture.matchId}/balls?since=7`,
    );

    expect(replay.status).toBe(200);
    expect(replay.body.balls.map((ball: { seq: number }) => ball.seq)).toEqual([
      7,
    ]);
    expect(replay.body.balls[0]).toMatchObject({
      type: "ball",
      matchId: fixture.matchId,
      seq: 7,
      deliveryNumber: 3,
      score: { totalRuns: 7, legalBalls: 3 },
    });
    expect(replay.body.balls[0].timestamp).toMatch(
      /^\d{4}-\d\d-\d\dT/,
    );
    expect(beyondBoundary.body).toEqual({ balls: [] });
  });

  it.each([
    ["negative", "since=-1"],
    ["fractional", "since=1.5"],
    ["malformed", "since=one"],
    ["unsafe integer", "since=9007199254740992"],
    ["repeated", "since=1&since=2"],
  ])("rejects a %s since parameter", async (_label, query) => {
    const fixture = await createFixture();
    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/balls?${query}`,
    );

    expect(response.status).toBe(400);
  });

  it("replays deliveries from historical match runs with stored score snapshots", async () => {
    const fixture = await createFixture();
    const firstRunSeq = await completeFirstRunWithHistoricalBall(fixture);
    const nextRun = await prisma.matchRun.create({
      data: {
        matchId: fixture.matchId,
        runNumber: 2,
        status: MatchRunStatus.LIVE,
      },
      select: { id: true },
    });
    const secondInnings = await prisma.innings.create({
      data: {
        matchId: fixture.matchId,
        matchRunId: nextRun.id,
        inningsNumber: 1,
        battingTeamId: fixture.teamAId,
        bowlingTeamId: fixture.teamBId,
        strikerId: fixture.strikerId,
        nonStrikerId: fixture.nonStrikerId,
        bowlerId: fixture.bowlerId,
        nextBatterIndex: 2,
        status: InningsStatus.LIVE,
      },
      select: { id: true },
    });
    const secondOver = await prisma.over.create({
      data: {
        matchId: fixture.matchId,
        inningsId: secondInnings.id,
        overNumber: 1,
        status: OverStatus.UPCOMING,
      },
      select: { id: true },
    });
    await storeBall(fixture, {
      seq: 2,
      deliveryNumber: 1,
      batterRuns: 4,
      scoreAfter: 4,
      legalBallsAfter: 1,
      overId: secondOver.id,
    });
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { currentSeq: 2 },
    });

    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/balls?since=${firstRunSeq - 1}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.balls.map(
      (ball: { seq: number }) => ball.seq,
    )).toEqual([1, 2]);
    expect(response.body.balls.map(
      (ball: { matchRunId: string }) => ball.matchRunId,
    )).toEqual([fixture.matchRunId, nextRun.id]);
    expect(response.body.balls.map(
      (ball: { score: { totalRuns: number } }) => ball.score.totalRuns,
    )).toEqual([2, 4]);
  });
});

describe("GET /api/matches/:id/scorecard", () => {
  it("includes the chase target in the second innings summary", async () => {
    const fixture = await createFixture();
    await prepareSecondInnings(fixture, 8);

    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/scorecard`,
    );

    expect(response.status).toBe(200);
    expect(response.body.innings).toHaveLength(2);
    expect(response.body.innings[1].summary.target).toBe(8);
  });

  it("calculates batting, bowling, extras, and chase-safe statistics from balls", async () => {
    const fixture = await createFixture();
    await deliver(fixture, { type: "RUNS", batterRuns: 4 });
    await deliver(fixture, { type: "WIDE" });
    await deliver(fixture, { type: "NO_BALL", batterRuns: 4 });
    await deliver(fixture, { type: "WICKET" });

    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/scorecard`,
    );

    expect(response.status).toBe(200);
    expect(response.body.innings).toHaveLength(1);
    expect(response.body.innings[0].summary).toMatchObject({
      totalRuns: 10,
      wickets: 1,
      legalBalls: 2,
      overs: "0.2",
      extras: { total: 2, wides: 1, noBalls: 1 },
    });
    const batter = response.body.innings[0].batting.find(
      (player: { playerId: string }) => player.playerId === fixture.strikerId,
    );
    expect(batter).toMatchObject({
      runs: 8,
      ballsFaced: 3,
      fours: 2,
      sixes: 0,
      dismissalStatus: "out",
    });
    const bowler = response.body.innings[0].bowling.find(
      (player: { playerId: string }) => player.playerId === fixture.bowlerId,
    );
    expect(bowler).toMatchObject({
      legalBalls: 2,
      overs: "0.2",
      runsConceded: 10,
      wickets: 1,
    });
    expect(bowler.economyRate).toBeCloseTo(30);
    expect(response.body.ballsFacedConvention).toContain(
      "no-balls count as balls faced",
    );
  });

  it("returns only innings from the latest match run", async () => {
    const fixture = await createFixture();
    await completeFirstRunWithHistoricalBall(fixture);
    const nextRun = await prisma.matchRun.create({
      data: {
        matchId: fixture.matchId,
        runNumber: 2,
        status: MatchRunStatus.LIVE,
      },
      select: { id: true },
    });
    await prisma.innings.create({
      data: {
        matchId: fixture.matchId,
        matchRunId: nextRun.id,
        inningsNumber: 1,
        battingTeamId: fixture.teamAId,
        bowlingTeamId: fixture.teamBId,
        strikerId: fixture.strikerId,
        nonStrikerId: fixture.nonStrikerId,
        bowlerId: fixture.bowlerId,
        nextBatterIndex: 2,
        status: InningsStatus.LIVE,
      },
    });

    const response = await request(app).get(
      `/api/matches/${fixture.matchId}/scorecard`,
    );

    expect(response.status).toBe(200);
    expect(response.body.matchRunId).toBe(nextRun.id);
    expect(response.body.innings[0].summary.totalRuns).toBe(0);
  });
});

describe("POST /api/matches/:id/simulate", () => {
  it("requires authentication and rejects fans", async () => {
    const fixture = await createFixture();
    const fanToken = await createAccount(UserRole.FAN);

    const unauthenticated = await request(app).post(
      `/api/matches/${fixture.matchId}/simulate`,
    );
    const fan = await request(app)
      .post(`/api/matches/${fixture.matchId}/simulate`)
      .set("Authorization", `Bearer ${fanToken}`);

    expect(unauthenticated.status).toBe(401);
    expect(fan.status).toBe(403);
  });

  it("allows an admin to create exactly one server-generated delivery", async () => {
    const fixture = await createFixture();
    const adminToken = await createAccount(UserRole.ADMIN);

    const response = await request(app)
      .post(`/api/matches/${fixture.matchId}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    const rowCount = await prisma.ball.count({
      where: { matchId: fixture.matchId },
    });
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: fixture.matchId },
      select: { currentSeq: true },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      type: "ball",
      matchId: fixture.matchId,
      seq: 1,
    });
    expect(rowCount).toBe(1);
    expect(match.currentSeq).toBe(1);
  });

  it("rejects caller-supplied delivery outcomes and serializes concurrent requests", async () => {
    const fixture = await createFixture();
    const adminToken = await createAccount(UserRole.ADMIN);
    const rejected = await request(app)
      .post(`/api/matches/${fixture.matchId}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ type: "WICKET" });

    expect(rejected.status).toBe(400);

    const [manualResponse, automaticDelivery] = await Promise.all([
      request(app)
        .post(`/api/matches/${fixture.matchId}/simulate`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({}),
      simulateNextDelivery(fixture.matchId),
    ]);
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: fixture.matchId },
      select: { currentSeq: true },
    });

    expect(manualResponse.status).toBe(200);
    expect([manualResponse.body.seq, automaticDelivery.seq].sort()).toEqual([
      1, 2,
    ]);
    expect(match.currentSeq).toBe(2);
    expect(
      await prisma.ball.count({ where: { matchId: fixture.matchId } }),
    ).toBe(2);
  });

  it("returns 404 for a missing match", async () => {
    const adminToken = await createAccount(UserRole.ADMIN);
    const response = await request(app)
      .post("/api/matches/missing-match/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(response.status).toBe(404);
  });
});
