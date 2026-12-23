import request from "supertest";
import { describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import app from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { settleOverPredictions } from "../../src/services/predictionSettlement.service.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { calculatePredictionPoints } from "../../src/utils/predictionScoring.js";
import { predictionBucketLabels, toPrismaPredictionBucket } from "../../src/utils/predictionBucket.js";
import { dot, predictionFixture } from "./fixture.js";

describe("bucket distance including both directions", () => {
  it.each([
    ["0-5", "0-5", 10], ["0-5", "6-10", 3], ["0-5", "11+", 0],
    ["6-10", "0-5", 3], ["6-10", "6-10", 10], ["6-10", "11+", 3],
    ["11+", "0-5", 0], ["11+", "6-10", 3], ["11+", "11+", 10],
  ] as const)("%s prediction for %s earns %i", (predicted, actual, points) => {
    expect(calculatePredictionPoints(predicted, actual)).toBe(points);
  });
});

describe("transactional prediction settlement", () => {
  it("waits for six legal deliveries and includes extras in the final bucket and history", async () => {
    const f = await predictionFixture(2, 3);
    await Promise.all(predictionBucketLabels.map((bucket, i) => f.predict(bucket, i)));
    await f.play(5, { type: "RUNS", batterRuns: 1 });
    await f.play(1, { type: "WIDE" });
    await f.play(1, { type: "NO_BALL", batterRuns: 4 });
    const where = { overId: f.overId };
    expect(await prisma.prediction.count({ where: { ...where, scoredAt: null, points: null } })).toBe(3);
    expect(await prisma.over.findUniqueOrThrow({ where: { id: f.overId } })).toMatchObject({
      totalRuns: 11, legalBalls: 5, scoredAt: null,
    });
    await f.play(1);
    const over = await prisma.over.findUniqueOrThrow({ where: { id: f.overId } });
    const picks = await prisma.prediction.findMany({ where, orderBy: { userId: "asc" } });
    expect(over.scoredAt).toBeInstanceOf(Date);
    expect(picks.map((p) => p.points)).toEqual([0, 3, 10]);
    for (const pick of picks) expect(pick.scoredAt).toEqual(over.scoredAt);
    const history = await request(app).get(f.url + "/predictions/me").set("Authorization", f.auth(2)).expect(200);
    expect(history.body.predictions).toMatchObject([{
      bucket: "11+", innings: 1, over: 1, actualRuns: 11, actualBucket: "11+",
      scoredAt: over.scoredAt!.toISOString(), points: 10, status: "scored",
    }]);
    expect(await ensureActiveMatchRun(f.matchId)).toMatchObject({ id: f.matchRunId, created: false });
    await f.play(1);
    expect(await prisma.prediction.findMany({ where, orderBy: { userId: "asc" } })).toEqual(picks);
  });

  it("marks an empty over once even when it ends the innings", async () => {
    const f = await predictionFixture(1);
    await f.play(6);
    expect(await prisma.over.findUniqueOrThrow({ where: { id: f.overId } }))
      .toMatchObject({ scoredAt: expect.any(Date), legalBalls: 6, totalRuns: 0 });
    expect(await prisma.$transaction((tx) => settleOverPredictions(tx, f.overId))).toBe(false);
  });

  it("admits one concurrent claim and leaves previously finalized rows unchanged", async () => {
    const f = await predictionFixture(1, 2);
    const pick = await f.predict("6-10");
    const previous = await f.predict("11+", 1);
    const oldTime = new Date("2025-01-01T00:00:00Z");
    await prisma.prediction.update({ where: { id: previous.id }, data: { scoredAt: oldTime, points: 10 } });
    await prisma.over.update({ where: { id: f.overId }, data: { status: "COMPLETED", legalBalls: 6, totalRuns: 10 } });
    const attempt = () => prisma.$transaction((tx) => settleOverPredictions(tx, f.overId));
    expect((await Promise.all([attempt(), attempt(), attempt()])).filter(Boolean)).toHaveLength(1);
    const stored = await prisma.prediction.findUniqueOrThrow({ where: { id: pick.id } });
    expect(stored.points).toBe(10);
    expect(await attempt()).toBe(false);
    expect(await prisma.prediction.findUniqueOrThrow({ where: { id: pick.id } })).toEqual(stored);
    expect(await prisma.prediction.findUniqueOrThrow({ where: { id: previous.id } }))
      .toMatchObject({ points: 10, scoredAt: oldTime });
  });

  it("rolls back the claim and all awards together, then permits a clean retry", async () => {
    const f = await predictionFixture(2, 3);
    await Promise.all(predictionBucketLabels.map((bucket, i) => f.predict(bucket, i)));
    await prisma.over.update({ where: { id: f.overId }, data: { status: "COMPLETED", legalBalls: 6, totalRuns: 5 } });
    await expect(prisma.$transaction(async (tx) => {
      await settleOverPredictions(tx, f.overId);
      expect(await tx.prediction.count({ where: { overId: f.overId, scoredAt: { not: null } } })).toBe(3);
      throw new Error("rollback");
    })).rejects.toThrow("rollback");
    expect(await prisma.prediction.count({ where: { overId: f.overId, points: null, scoredAt: null } })).toBe(3);
    expect((await prisma.over.findUniqueOrThrow({ where: { id: f.overId } })).scoredAt).toBeNull();
    expect(await prisma.$transaction((tx) => settleOverPredictions(tx, f.overId))).toBe(true);
  });

  it("voids an all-out partial over and its unplayed successor, including a racing submission", async () => {
    const f = await predictionFixture(3, 2);
    await f.play(1, { type: "WICKET" });
    await f.predict("0-5", 0, 2);
    await f.play(8, { type: "WICKET" });
    await f.predict("6-10", 0, 3);
    const [racing] = await Promise.allSettled([
      f.predict("11+", 1, 3), f.play(1, { type: "WICKET" }),
    ]);
    const history = await request(app).get(f.url + "/predictions/me").set("Authorization", f.auth()).expect(200);
    expect(history.body.predictions).toMatchObject([
      { innings: 1, over: 2, status: "void", points: null, actualRuns: 0, actualBucket: null, scoredAt: expect.any(String) },
      { innings: 1, over: 3, status: "void", points: null, actualRuns: null, actualBucket: null, scoredAt: expect.any(String) },
    ]);
    if (racing.status === "rejected") expect(racing.reason).toMatchObject({ statusCode: 409 });
    const picks = await prisma.prediction.findMany({ where: { over: { matchId: f.matchId } } });
    expect(picks).toHaveLength(racing.status === "fulfilled" ? 3 : 2);
    expect(picks.every((p) => p.scoredAt && p.points === null)).toBe(true);
    const me = await request(app).get(f.url + "/leaderboard/me").set("Authorization", f.auth()).expect(200);
    expect(me.body).toMatchObject({ rank: null, totalPredictions: 0, incorrectPredictions: 0, voidPredictions: 2, accuracy: 0 });
    expect((await request(app).get(f.url + "/leaderboard").expect(200)).body.leaderboard).toEqual([]);
  });

  it("scores a chase completed exactly on ball six, voiding only the unplayed over", async () => {
    const f = await predictionFixture(2);
    await f.play(12);
    await f.predict("0-5", 0, 1, 2);
    await f.play(5, dot);
    await f.predict("6-10", 0, 2, 2);
    const result = await simulateNextDelivery(f.matchId, { delivery: { type: "RUNS", batterRuns: 1 } });
    expect(result).toMatchObject({ overCompleted: true, matchCompleted: true, completedOverRuns: 1 });
    const history = await request(app).get(f.url + "/predictions/me").set("Authorization", f.auth()).expect(200);
    expect(history.body.predictions).toMatchObject([
      { over: 1, status: "scored", points: 10, actualRuns: 1 },
      { over: 2, status: "void", points: null },
    ]);
  });

  it("measures two settlement statements for 500 predictions and streams all ranks", async () => {
    const f = await predictionFixture(1, 500);
    await prisma.prediction.createMany({ data: f.fans.map((fan, index) => ({
      overId: f.overId, userId: fan.id, bucket: toPrismaPredictionBucket(predictionBucketLabels[index % 3]),
    })) });
    await prisma.over.update({ where: { id: f.overId }, data: { status: "COMPLETED", legalBalls: 6, totalRuns: 6 } });
    const measured = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
      log: [{ level: "query", emit: "event" }],
    });
    const queries: string[] = [];
    measured.$on("query", ({ query }) => queries.push(query));
    try {
      const ms = await measured.$transaction(async (tx) => {
        const start = performance.now();
        await settleOverPredictions(tx, f.overId);
        return performance.now() - start;
      });
      const updates = queries.filter((query) => /^\s*UPDATE/.test(query));
      console.log(`500 predictions: ${ms.toFixed(2)} ms, ${updates.length} UPDATEs (transaction control excluded)`);
      expect(updates).toHaveLength(2);
    } finally {
      await measured.$disconnect();
    }
    const response = await request(app).get(f.url + "/leaderboard").expect(200);
    expect(response.body.leaderboard.map((entry: { rank: number }) => entry.rank))
      .toEqual(Array.from({ length: 500 }, (_, index) => index + 1));
  });
});
