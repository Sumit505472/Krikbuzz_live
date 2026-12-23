import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  InningsStatus,
  MatchRunStatus,
  MatchStatus,
  OverStatus,
  PredictionBucket,
  UserRole,
} from "../../src/generated/prisma/enums.js";
import app from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { runsToPredictionBucket } from "../../src/utils/predictionBucket.js";
import { generateToken } from "../../src/utils/jwt.js";
import {
  createSimulatorFixture,
  deleteSimulatorFixture,
  type SimulatorFixture,
} from "../simulator/fixture.js";
import { afterAll, afterEach, describe, expect, it } from "vitest";

const fixtures: SimulatorFixture[] = [];
const userIds: string[] = [];
const endpoint = (matchId: string) => `/api/matches/${matchId}/predictions`;

async function createFixture(options: Parameters<typeof createSimulatorFixture>[0] = {}) {
  const fixture = await createSimulatorFixture(options);
  fixtures.push(fixture);
  return fixture;
}

async function createFan() {
  const user = await prisma.user.create({
    data: {
      name: "Prediction test fan",
      email: `prediction-${randomUUID()}@example.test`,
      passwordHash: "test-hash-not-used",
      role: UserRole.FAN,
    },
    select: { id: true },
  });
  userIds.push(user.id);
  return { id: user.id, token: generateToken(user.id) };
}

function submit(matchId: string, token: string, body: unknown) {
  return request(app).post(endpoint(matchId)).set("Authorization", `Bearer ${token}`).send(body as object);
}

async function createLiveOver(fixture: SimulatorFixture, liveOverNumber: number) {
  const now = new Date();
  await prisma.$transaction(async (transaction) => {
    for (let overNumber = 1; overNumber < liveOverNumber; overNumber += 1) {
      await transaction.over.upsert({
        where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber } },
        create: {
          matchId: fixture.matchId,
          inningsId: fixture.inningsId,
          overNumber,
          totalRuns: 0,
          legalBalls: 6,
          status: OverStatus.COMPLETED,
          startedAt: now,
          completedAt: now,
        },
        update: {
          status: OverStatus.COMPLETED,
          legalBalls: 6,
          startedAt: now,
          completedAt: now,
        },
      });
    }
    await transaction.over.upsert({
      where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: liveOverNumber } },
      create: {
        matchId: fixture.matchId,
        inningsId: fixture.inningsId,
        overNumber: liveOverNumber,
        status: OverStatus.LIVE,
        startedAt: now,
      },
      update: { status: OverStatus.LIVE, startedAt: now, completedAt: null },
    });
    if (liveOverNumber < 20) {
      await transaction.over.upsert({
        where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: liveOverNumber + 1 } },
        create: {
          matchId: fixture.matchId,
          inningsId: fixture.inningsId,
          overNumber: liveOverNumber + 1,
          status: OverStatus.UPCOMING,
        },
        update: { status: OverStatus.UPCOMING, startedAt: null, completedAt: null },
      });
    }
    await transaction.innings.update({
      where: { id: fixture.inningsId },
      data: { legalBalls: (liveOverNumber - 1) * 6 },
    });
  });
}

async function startNextRun(fixture: SimulatorFixture) {
  const next = await prisma.$transaction(async (transaction) => {
    await transaction.matchRun.update({ where: { id: fixture.matchRunId }, data: { status: MatchRunStatus.COMPLETED } });
    await transaction.innings.update({ where: { id: fixture.inningsId }, data: { status: InningsStatus.COMPLETED } });
    const run = await transaction.matchRun.create({
      data: { matchId: fixture.matchId, runNumber: 2, status: MatchRunStatus.LIVE },
      select: { id: true },
    });
    const innings = await transaction.innings.create({
      data: {
        matchId: fixture.matchId,
        matchRunId: run.id,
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
    await transaction.over.create({
      data: { matchId: fixture.matchId, inningsId: innings.id, overNumber: 1, status: OverStatus.UPCOMING },
    });
    return { runId: run.id, inningsId: innings.id };
  });
  fixture.matchRunId = next.runId;
  fixture.inningsId = next.inningsId;
  return next;
}

afterEach(async () => {
  const fixturesToDelete = fixtures.splice(0);
  const usersToDelete = userIds.splice(0);
  await Promise.all(fixturesToDelete.map(deleteSimulatorFixture));
  if (usersToDelete.length) await prisma.user.deleteMany({ where: { id: { in: usersToDelete } } });
});

afterAll(async () => { await prisma.$disconnect(); });

describe("prediction bucket conversions", () => {
  it.each([
    [0, "0-5"], [5, "0-5"], [6, "6-10"], [10, "6-10"], [11, "11+"], [25, "11+"],
  ] as const)("maps %i runs to %s", (runs, label) => {
    expect(runsToPredictionBucket(runs)).toBe(label);
  });
  it("rejects negative and fractional run totals", () => {
    expect(() => runsToPredictionBucket(-1)).toThrow(RangeError);
    expect(() => runsToPredictionBucket(1.5)).toThrow(RangeError);
  });
});

describe("POST /api/matches/:id/predictions", () => {
  it.each([
    ["0-5", PredictionBucket.RUNS_0_TO_5],
    ["6-10", PredictionBucket.RUNS_6_TO_10],
    ["11+", PredictionBucket.RUNS_11_PLUS],
  ] as const)("creates a prediction for bucket %s using the authenticated user", async (bucket, storedBucket) => {
    const fixture = await createFixture();
    const fan = await createFan();
    const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket });
    const stored = await prisma.prediction.findUniqueOrThrow({ where: { id: response.body.prediction.id } });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ prediction: {
      id: stored.id, matchId: fixture.matchId, innings: 1, over: 1, bucket, points: null,
    } });
    expect(stored).toMatchObject({ userId: fan.id, overId: expect.any(String), bucket: storedBucket, points: null });
  });

  it("rejects missing and invalid bearer tokens", async () => {
    const fixture = await createFixture();
    const body = { innings: 1, over: 1, bucket: "0-5" };
    const missing = await request(app).post(endpoint(fixture.matchId)).send(body);
    const invalid = await request(app).post(endpoint(fixture.matchId)).set("Authorization", "Bearer not-a-jwt").send(body);
    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
  });

  it.each([
    ["unknown bucket", { innings: 1, over: 1, bucket: "5-10" }],
    ["invalid innings", { innings: 0, over: 1, bucket: "0-5" }],
    ["negative over", { innings: 1, over: -1, bucket: "0-5" }],
    ["fractional over", { innings: 1, over: 1.5, bucket: "0-5" }],
    ["unknown field", { innings: 1, over: 1, bucket: "0-5", role: "ADMIN" }],
    ["client user ID", { innings: 1, over: 1, bucket: "0-5", userId: "another-user" }],
    ["client points", { innings: 1, over: 1, bucket: "0-5", points: 10 }],
  ])("rejects %s without creating a row", async (_label, body) => {
    const fixture = await createFixture();
    const fan = await createFan();
    const response = await submit(fixture.matchId, fan.token, body);
    expect(response.status).toBe(400);
    expect(await prisma.prediction.count({ where: { over: { matchId: fixture.matchId } } })).toBe(0);
  });

  it("returns 404 for an unknown match", async () => {
    const fan = await createFan();
    const response = await submit("missing-match", fan.token, { innings: 1, over: 1, bucket: "0-5" });
    expect(response.status).toBe(404);
  });

  it("accepts only the immediate upcoming over while the seventh is live", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    await createLiveOver(fixture, 7);
    const blocked = await Promise.all([
      submit(fixture.matchId, fan.token, { innings: 1, over: 6, bucket: "0-5" }),
      submit(fixture.matchId, fan.token, { innings: 1, over: 7, bucket: "0-5" }),
      submit(fixture.matchId, fan.token, { innings: 1, over: 9, bucket: "0-5" }),
    ]);
    const accepted = await submit(fixture.matchId, fan.token, { innings: 1, over: 8, bucket: "6-10" });
    expect(blocked.map((response) => response.status)).toEqual([409, 409, 409]);
    expect(accepted.status).toBe(201);
    expect(accepted.body.prediction.over).toBe(8);
  });

  it("accepts over eight immediately after over seven completes", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    await createLiveOver(fixture, 7);
    await prisma.over.update({
      where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 7 } },
      data: { status: OverStatus.COMPLETED, legalBalls: 6, completedAt: new Date() },
    });
    await prisma.innings.update({ where: { id: fixture.inningsId }, data: { legalBalls: 42 } });
    const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 8, bucket: "6-10" });
    expect(response.status).toBe(201);
    expect(response.body.prediction.over).toBe(8);
  });

  it("rejects another innings, the live over, completed overs, and distant futures", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    await createLiveOver(fixture, 7);
    const attempts = await Promise.all([
      submit(fixture.matchId, fan.token, { innings: 2, over: 8, bucket: "0-5" }),
      submit(fixture.matchId, fan.token, { innings: 1, over: 7, bucket: "0-5" }),
      submit(fixture.matchId, fan.token, { innings: 1, over: 6, bucket: "0-5" }),
      submit(fixture.matchId, fan.token, { innings: 1, over: 9, bucket: "0-5" }),
    ]);
    expect(attempts.every((response) => response.status === 409)).toBe(true);
    expect(attempts.map((response) => response.body.code)).toEqual([
      "INVALID_PREDICTION_OVER", "PREDICTION_LOCKED", "PREDICTION_LOCKED", "INVALID_PREDICTION_OVER",
    ]);
  });

  it("allows the first over before its first delivery", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "11+" });
    expect(response.status).toBe(201);
  });

  it.each([
    ["wide", { type: "WIDE" }],
    ["no-ball", { type: "NO_BALL", batterRuns: 0 }],
  ] as const)("locks predictions on a first-delivery %s", async (_label, delivery) => {
    const fixture = await createFixture({ maxOvers: 2 });
    const fan = await createFan();
    await simulateNextDelivery(fixture.matchId, { delivery });
    const liveOver = await prisma.over.findUniqueOrThrow({
      where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 1 } },
    });
    const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" });
    expect(liveOver).toMatchObject({ status: OverStatus.LIVE, legalBalls: 0 });
    expect(liveOver.startedAt).toBeInstanceOf(Date);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("PREDICTION_LOCKED");
  });

  it("rejects closed innings, completed matches and a nonexistent over after the final live over", async () => {
    const completedInnings = await createFixture();
    const fan = await createFan();
    await prisma.innings.update({ where: { id: completedInnings.inningsId }, data: { status: InningsStatus.COMPLETED } });
    const noInnings = await submit(completedInnings.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" });
    expect(noInnings.status).toBe(409);
    expect(noInnings.body.code).toBe("MATCH_NOT_ACTIVE");

    const completedMatch = await createFixture();
    await prisma.match.update({ where: { id: completedMatch.matchId }, data: { status: MatchStatus.COMPLETED } });
    const noMatch = await submit(completedMatch.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" });
    expect(noMatch.status).toBe(409);
    expect(noMatch.body.code).toBe("MATCH_NOT_ACTIVE");

    const finalOver = await createFixture({ maxOvers: 2 });
    await createLiveOver(finalOver, 2);
    const beyondLimit = await submit(finalOver.matchId, fan.token, { innings: 1, over: 3, bucket: "0-5" });
    expect(beyondLimit.status).toBe(409);
  });

  it("returns one stored prediction and nine coded duplicate conflicts for ten simultaneous requests", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    const responses = await Promise.all(Array.from({ length: 10 }, () =>
      submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "6-10" }),
    ));
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    const conflicts = responses.filter((response) => response.status === 409);
    expect(conflicts).toHaveLength(9);
    expect(conflicts.every((response) => response.body.code === "PREDICTION_ALREADY_EXISTS")).toBe(true);
    expect(await prisma.prediction.count({ where: { over: { matchId: fixture.matchId } } })).toBe(1);
  });

  it("allows multiple users to predict the same upcoming over", async () => {
    const fixture = await createFixture();
    const fans = await Promise.all(Array.from({ length: 5 }, createFan));
    const responses = await Promise.all(fans.map((fan, index) =>
      submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: index % 2 ? "0-5" : "11+" }),
    ));
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    expect(await prisma.prediction.count({ where: { over: { matchId: fixture.matchId } } })).toBe(5);
  });

  it("serializes a simultaneous first-delivery race into a valid lock order", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const fan = await createFan();
    const [predictionResponse] = await Promise.all([
      submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" }),
      simulateNextDelivery(fixture.matchId, { delivery: { type: "WIDE" } }),
    ]);
    const storedCount = await prisma.prediction.count({ where: { userId: fan.id } });
    const firstOver = await prisma.over.findUniqueOrThrow({
      where: { inningsId_overNumber: { inningsId: fixture.inningsId, overNumber: 1 } },
    });
    if (predictionResponse?.status === 201) {
      expect(storedCount).toBe(1);
      const stored = await prisma.prediction.findFirstOrThrow({ where: { userId: fan.id }, select: { createdAt: true } });
      expect(stored.createdAt.getTime()).toBeLessThanOrEqual(firstOver.startedAt!.getTime());
    } else {
      expect(predictionResponse?.status).toBe(409);
      expect(predictionResponse?.body.code).toBe("PREDICTION_LOCKED");
      expect(storedCount).toBe(0);
    }
    expect(firstOver.status).toBe(OverStatus.LIVE);
  });

  it("accepts a prediction before the simulator can acquire its conflicting match lock", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const fan = await createFan();
    let deliveryPromise: ReturnType<typeof simulateNextDelivery> | undefined;
    await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${fixture.matchId} FOR SHARE`;
      const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" });
      expect(response.status).toBe(201);
      deliveryPromise = simulateNextDelivery(fixture.matchId, { delivery: { type: "WIDE" } });
    });
    if (!deliveryPromise) throw new Error("The controlled simulator delivery was not queued");
    const delivery = await deliveryPromise;
    expect(delivery.delivery.outcome.type).toBe("WIDE");
    expect(await prisma.prediction.count({ where: { userId: fan.id } })).toBe(1);
  });

  it("rejects a prediction after a first illegal delivery has committed", async () => {
    const fixture = await createFixture({ maxOvers: 2 });
    const fan = await createFan();
    await simulateNextDelivery(fixture.matchId, { delivery: { type: "NO_BALL", batterRuns: 0 } });
    const response = await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "0-5" });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("PREDICTION_LOCKED");
    expect(await prisma.prediction.count({ where: { over: { matchId: fixture.matchId } } })).toBe(0);
  });
});

describe("prediction read endpoints", () => {
  it("returns the open first-over opportunity and documents a closed final-over window", async () => {
    const fixture = await createFixture({ maxOvers: 1 });
    const open = await request(app).get(`${endpoint(fixture.matchId)}/current`);
    expect(open.status).toBe(200);
    expect(open.body).toEqual({
      matchId: fixture.matchId,
      matchRunId: fixture.matchRunId,
      innings: 1,
      over: 1,
      isOpen: true,
      availableBuckets: ["0-5", "6-10", "11+"],
    });
    await createLiveOver(fixture, 1);
    const closed = await request(app).get(`${endpoint(fixture.matchId)}/current`);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ isOpen: false, innings: 1, over: null, closedReason: "NO_UPCOMING_OVER" });
  });

  it("returns 404 for a missing match and an empty authenticated history when no run exists", async () => {
    const fan = await createFan();
    const missingOpportunity = await request(app).get(`${endpoint("unknown")}/current`);
    expect(missingOpportunity.status).toBe(404);
    const fixture = await createFixture();
    const history = await request(app).get(`${endpoint(fixture.matchId)}/me`).set("Authorization", `Bearer ${fan.token}`);
    expect(history.status).toBe(200);
    expect(history.body).toMatchObject({ matchId: fixture.matchId, matchRunId: fixture.matchRunId, predictions: [] });
  });

  it("requires authentication for private history and keeps user history private", async () => {
    const fixture = await createFixture();
    const [owner, other] = await Promise.all([createFan(), createFan()]);
    await submit(fixture.matchId, owner.token, { innings: 1, over: 1, bucket: "6-10" });
    await submit(fixture.matchId, other.token, { innings: 1, over: 1, bucket: "11+" });
    await prisma.prediction.updateMany({
      where: { userId: owner.id },
      data: { points: 10, scoredAt: new Date() },
    });

    const unauthorized = await request(app).get(`${endpoint(fixture.matchId)}/me`);
    const ownHistory = await request(app).get(`${endpoint(fixture.matchId)}/me`).set("Authorization", `Bearer ${owner.token}`);
    const otherHistory = await request(app).get(`${endpoint(fixture.matchId)}/me`).set("Authorization", `Bearer ${other.token}`);
    expect(unauthorized.status).toBe(401);
    expect(ownHistory.body.predictions).toHaveLength(1);
    expect(ownHistory.body.predictions[0]).toMatchObject({ innings: 1, over: 1, bucket: "6-10", points: 10, status: "scored" });
    expect(otherHistory.body.predictions).toHaveLength(1);
    expect(otherHistory.body.predictions[0]).toMatchObject({ bucket: "11+", points: null, status: "pending" });
    expect(JSON.stringify(ownHistory.body)).not.toContain(other.id);
  });

  it("orders history by innings and over and isolates it to the latest MatchRun", async () => {
    const fixture = await createFixture();
    const fan = await createFan();
    await createLiveOver(fixture, 3);
    await submit(fixture.matchId, fan.token, { innings: 1, over: 4, bucket: "0-5" });
    await startNextRun(fixture);
    await submit(fixture.matchId, fan.token, { innings: 1, over: 1, bucket: "11+" });

    const history = await request(app).get(`${endpoint(fixture.matchId)}/me`).set("Authorization", `Bearer ${fan.token}`);
    expect(history.status).toBe(200);
    expect(history.body.matchRunId).toBe(fixture.matchRunId);
    expect(history.body.predictions).toHaveLength(1);
    expect(history.body.predictions[0]).toMatchObject({ innings: 1, over: 1, bucket: "11+" });
  });
});
