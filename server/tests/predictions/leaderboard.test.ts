import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { getLeaderboardController } from "../../src/controllers/leaderboard.controller.js";
import app from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { getLeaderboardUpdate } from "../../src/services/leaderboard.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { predictionFixture } from "./fixture.js";

describe("current game standings", () => {
  it("releases the standings cursor when a client disconnects before writing", async () => {
    const f = await predictionFixture(2, 2);
    const response = { type: vi.fn(), destroyed: true, write: vi.fn(), end: vi.fn() };
    await getLeaderboardController({ params: { id: f.matchId } } as unknown as Request, response as unknown as Response, vi.fn());
    expect(response.write).not.toHaveBeenCalled();
    expect(response.end).not.toHaveBeenCalled();
    await request(app).get(f.url + "/leaderboard").expect(200);
  });

  it("returns empty standings and zero stats without participation, rejects unknown matches", async () => {
    const f = await predictionFixture(2, 2);
    const url = f.url + "/leaderboard";
    await request(app).get("/api/matches/missing-game/leaderboard").expect(404);
    await request(app).get("/api/matches/missing-game/leaderboard/me").set("Authorization", f.auth()).expect(404);
    await request(app).get(url + "/me").expect(401);
    await request(app).get(url + "/me").set("Authorization", "Bearer invalid").expect(401);
    await f.predict("0-5");
    expect((await request(app).get(url).expect(200)).body).toEqual({
      matchId: f.matchId, matchRunId: f.matchRunId, leaderboard: [],
    });
    const empty = await request(app).get(url + "/me?userId=" + f.fans[0].id).set("Authorization", f.auth(1)).expect(200);
    expect(empty.body).toEqual({
      matchId: f.matchId, matchRunId: f.matchRunId, userId: f.fans[1].id, rank: null,
      totalPoints: 0, totalPredictions: 0, correctPredictions: 0, adjacentPredictions: 0,
      incorrectPredictions: 0, voidPredictions: 0, pendingPredictions: 0, accuracy: 0,
    });
    const pending = await request(app).get(url + "/me").set("Authorization", f.auth()).expect(200);
    expect(pending.body).toMatchObject({ rank: null, pendingPredictions: 1, accuracy: 0 });
    const history = await request(app).get(f.url + "/predictions/me").set("Authorization", f.auth()).expect(200);
    expect(history.body.predictions).toMatchObject([{
      status: "pending", actualRuns: null, actualBucket: null, points: null, scoredAt: null,
    }]);
  });

  it("combines innings, excludes pending and void picks and resets rankings on a new run", async () => {
    const f = await predictionFixture(2, 3);
    const url = f.url + "/leaderboard";
    await f.predict("0-5");
    await f.predict("11+", 1);
    await f.predict("0-5", 2);
    await f.play(6);
    await f.predict("6-10", 0, 2);
    await f.predict("0-5", 2, 2);
    await f.play(6);
    await f.predict("11+", 0, 1, 2);
    await f.play(5);
    await f.predict("0-5", 0, 2, 2);
    const pending = await request(app).get(url + "/me").set("Authorization", f.auth()).expect(200);
    expect(pending.body).toMatchObject({ pendingPredictions: 2, totalPredictions: 2, accuracy: 50 });
    await f.play(1, { type: "RUNS", batterRuns: 1 });
    const board = (await request(app).get(url).expect(200)).body;
    expect(board.leaderboard).toEqual([
      { rank: 1, userId: f.fans[2].id, name: f.fans[2].name, totalPoints: 20, correctPredictions: 2,
        adjacentPredictions: 0, totalPredictions: 2, accuracy: 100 },
      { rank: 2, userId: f.fans[0].id, name: f.fans[0].name, totalPoints: 13, correctPredictions: 1,
        adjacentPredictions: 1, totalPredictions: 3, accuracy: 33.33 },
      { rank: 3, userId: f.fans[1].id, name: f.fans[1].name, totalPoints: 0, correctPredictions: 0,
        adjacentPredictions: 0, totalPredictions: 1, accuracy: 0 },
    ]);
    const me = await request(app).get(url + "/me?userId=" + f.fans[2].id).set("Authorization", f.auth()).expect(200);
    expect(me.body).toMatchObject({
      rank: 2, totalPoints: 13, correctPredictions: 1, adjacentPredictions: 1, totalPredictions: 3,
      incorrectPredictions: 1, voidPredictions: 1, pendingPredictions: 0, accuracy: 33.33,
    });

    const next = await ensureActiveMatchRun(f.matchId);
    expect((await request(app).get(url).expect(200)).body).toEqual({
      matchId: f.matchId, matchRunId: next.id, leaderboard: [],
    });
    const fresh = await request(app).get(url + "/me").set("Authorization", f.auth()).expect(200);
    expect(fresh.body).toMatchObject({ rank: null, totalPoints: 0, voidPredictions: 0 });
    const delayed = await getLeaderboardUpdate(f.matchId, f.matchRunId, 6);
    expect(delayed.leaderboard[0]).toMatchObject({ userId: f.fans[0].id, totalPoints: 10, totalPredictions: 1 });
    expect((await getLeaderboardUpdate(f.matchId, f.matchRunId, 18)).leaderboard).toEqual(board.leaderboard);
  }, 15_000);

  it("breaks a 30-point tie by exact picks then bytewise user ID, with sequential ranks", async () => {
    const f = await predictionFixture(10, 3);
    const now = new Date();
    await prisma.over.update({ where: { id: f.overId }, data: {
      status: "COMPLETED", legalBalls: 6, scoredAt: now,
    } });
    await prisma.over.createMany({ data: Array.from({ length: 9 }, (_, i) => ({
      inningsId: f.inningsId, matchId: f.matchId, overNumber: i + 2, status: "COMPLETED" as const,
      legalBalls: 6, scoredAt: now,
    })) });
    const overs = await prisma.over.findMany({ where: { inningsId: f.inningsId } });
    await prisma.prediction.createMany({ data: overs.flatMap((over) => [
      { userId: f.fans[0].id, overId: over.id, bucket: "RUNS_6_TO_10" as const, points: 3, scoredAt: now },
      ...f.fans.slice(1).map(({ id }) => ({
        userId: id, overId: over.id, scoredAt: now, points: over.overNumber <= 3 ? 10 : 0,
        bucket: over.overNumber <= 3 ? "RUNS_0_TO_5" as const : "RUNS_11_PLUS" as const,
      })),
    ]) });
    const board = await request(app).get(f.url + "/leaderboard").expect(200);
    expect(board.body.leaderboard).toMatchObject([
      { rank: 1, userId: f.fans[1].id, correctPredictions: 3, totalPoints: 30 },
      { rank: 2, userId: f.fans[2].id, correctPredictions: 3, totalPoints: 30 },
      { rank: 3, userId: f.fans[0].id, correctPredictions: 0, totalPoints: 30 },
    ]);
  });
});
