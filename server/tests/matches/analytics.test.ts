import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { disconnectRedis, redisClient } from "../../src/config/redis.js";
import type { DeliveryOutcome } from "../../src/cricket/types.js";
import { getMatchAnalytics } from "../../src/services/analytics.service.js";
import { matchPhases } from "../../src/services/matchAnalytics.js";
import { estimateWinProbability } from "../../src/services/winProbability.service.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";

const chase = {
  target: 180, maxOvers: 20, totalRuns: 91, legalBalls: 60, wickets: 3,
  recentRuns: 18, recentLegalBalls: 12, phase: matchPhases(20)[1],
};

describe("chase heuristic", () => {
  it("normalizes even extreme scores and reserves certainty for results", () => {
    for (const target of [92, 130, 180, 260, 999]) {
      for (const wickets of [0, 4, 9]) {
        const p = estimateWinProbability({ ...chase, target, wickets })!;
        expect(p.chasing + p.defending).toBe(100);
        expect(p.chasing).toBeGreaterThan(0);
        expect(p.chasing).toBeLessThan(100);
      }
    }
    expect(estimateWinProbability({ ...chase, target: null })).toBeNull();
  });

  it("rewards boundaries and momentum, penalizes dots and wickets, and damps early swings", () => {
    const p = (values: Partial<typeof chase>) => estimateWinProbability({ ...chase, ...values })!.chasing;
    expect(p({ recentRuns: 32 })).toBeGreaterThan(p({ recentRuns: 6 }));
    expect(p({ totalRuns: 97, legalBalls: 61 })).toBeGreaterThan(p({}));
    expect(p({ legalBalls: 61 })).toBeLessThan(p({}));
    expect(p({ wickets: 4, legalBalls: 61 })).toBeLessThan(p({ legalBalls: 61 }));
    const first = { legalBalls: 1, wickets: 0, recentLegalBalls: 1, phase: matchPhases(20)[0] };
    expect(p({ ...first, totalRuns: 6, recentRuns: 6 }) - p({ ...first, totalRuns: 0, recentRuns: 0 }))
      .toBeLessThan(20);
  });

  it.each([
    [182, 94, 5, "win", 100], [178, 120, 6, "win", 0],
    [100, 80, 10, "win", 0], [179, 120, 8, "tie", 50], [179, 97, 10, "tie", 50],
  ] as const)("resolves %i runs after %i balls and %i wickets", (totalRuns, legalBalls, wickets, kind, chasing) => {
    expect(estimateWinProbability({ ...chase, totalRuns, legalBalls, wickets }))
      .toEqual({ kind, chasing, defending: 100 - chasing });
  });

  it("partitions standard and short formats without overlap or missing overs", () => {
    for (const [length, ranges] of [
      [20, [[1, 6], [7, 15], [16, 20]]], [10, [[1, 3], [4, 7], [8, 10]]],
      [2, [[1, 1], [2, 2]]], [1, [[1, 1]]],
    ] as const) {
      expect(matchPhases(length).map((p) => [p.fromOver, p.toOver])).toEqual(ranges);
    }
  });
});

let fixture: SimulatorFixture | undefined;
async function setup(maxOvers = 1) {
  fixture = await createSimulatorFixture({ maxOvers });
  return fixture.matchId;
}
const dot = { type: "RUNS", batterRuns: 0 } as const;
const six = { type: "RUNS", batterRuns: 6 } as const;
const wicket = { type: "WICKET" } as const;
async function play(...deliveries: DeliveryOutcome[]) {
  for (const delivery of deliveries) await simulateNextDelivery(fixture!.matchId, { delivery });
}

afterEach(async () => {
  vi.restoreAllMocks();
  if (fixture) await deleteSimulatorFixture(fixture);
  fixture = undefined;
});
afterAll(async () => {
  await disconnectRedis();
  await prisma.$disconnect();
});

describe("GET /api/matches/:id/analytics", () => {
  it("validates params, rejects extra query fields and reports unknown IDs", async () => {
    await request(app).get("/api/matches/%20/analytics").expect(400);
    await request(app).get("/api/matches/demo/analytics?since=1").expect(400);
    await request(app).get(`/api/matches/${randomUUID()}/analytics`).expect(404);
  });

  it("serves a public empty state before the first ball and withholds first innings odds", async () => {
    const id = await setup();
    const path = `/api/matches/${id}/analytics`;
    const empty = await request(app).get(path).expect(200);
    expect(empty.body).toMatchObject({
      matchId: id, asOfSequence: 0, probability: null, probabilityHistory: [], keyEvents: [],
      innings: [{ overs: [], partnerships: [] }],
    });
    await play(six);
    const first = await request(app).get(path).expect(200);
    expect(first.body).toMatchObject({ asOfSequence: 1, probability: null, probabilityHistory: [] });
  });

  it("rejects a truncated history instead of producing a plausible partial chart", async () => {
    const id = await setup();
    await play(six);
    vi.spyOn(prisma.ball, "findMany").mockResolvedValueOnce([]);
    await request(app).get(`/api/matches/${id}/analytics`).expect(409);
    expect((await getMatchAnalytics(id)).innings[0].overs[0].runs).toBe(6);
  });

  it("counts extras, strike changes, wickets, stands, phases and partial overs", async () => {
    const id = await setup(3);
    await play({ type: "WIDE" }, { type: "NO_BALL", batterRuns: 4 }, { type: "RUNS", batterRuns: 1 },
      six, wicket, dot, dot, six, { type: "WIDE" }, wicket);
    const { innings: [first], keyEvents } = await getMatchAnalytics(id);
    expect(first.overs).toMatchObject([
      { over: 1, runs: 19, wickets: 1, legalBalls: 6, cumulativeRuns: 19, runRate: 19, requiredRunRate: null },
      { over: 2, runs: 1, wickets: 1, legalBalls: 1, cumulativeRuns: 20, runRate: 120 / 7 },
    ]);
    expect(first.partnerships).toMatchObject([
      { runs: 13, legalBalls: 3, runRate: 26 }, { runs: 7, legalBalls: 4, runRate: 10.5 },
    ]);
    expect(first.partnerships[0].batters).toEqual([expect.stringMatching(/ 1$/), expect.stringMatching(/ 2$/)]);
    expect(first.phases).toMatchObject([
      { name: "Powerplay", runs: 19, wickets: 1, runRate: 19 },
      { name: "Middle", runs: 1, wickets: 1, runRate: 6 },
      { name: "Death", runs: 0, wickets: 0, runRate: null },
    ]);
    expect(keyEvents.map((e) => [e.type, e.over, e.seq])).toEqual([
      ["wicket", 1, 5], ["expensive_over", 1, 8], ["wicket", 2, 10],
    ]);
  });

  it("identifies the delivery crossing 50 for the partnership and team only once", async () => {
    const id = await setup(2);
    await play(...Array(10).fill(six));
    const { keyEvents } = await getMatchAnalytics(id);
    expect(keyEvents.filter((e) => e.seq === 9).map((e) => e.type))
      .toEqual(["expensive_over", "partnership", "milestone"]);
    expect(keyEvents.filter((e) => e.type === "partnership")).toHaveLength(1);
  });

  it("pins each chase point to its prefix through an illegal-ball finish and a new run at the same seq", async () => {
    const id = await setup();
    await play(six, six, dot, dot, dot, dot);
    expect((await getMatchAnalytics(id)).probability).toBeNull();
    await play({ type: "WIDE" }, { type: "NO_BALL", batterRuns: 4 }, wicket);
    const mid = await getMatchAnalytics(id);
    expect(mid.probabilityHistory.map((p) => [p.seq, p.overs, p.runs])).toEqual([
      [7, "0.0", 1], [8, "0.0", 6], [9, "0.1", 6],
    ]);
    expect(mid.probabilityHistory[1].chasing).toBeGreaterThan(mid.probabilityHistory[0].chasing);
    expect(mid.probabilityHistory[2].chasing).toBeLessThan(mid.probabilityHistory[1].chasing);
    expect(mid.innings[1].overs[0]).toMatchObject({ runRate: 36, requiredRunRate: 8.4 });
    await play(six, { type: "WIDE" });
    const end = await getMatchAnalytics(id);
    expect(end.probabilityHistory.slice(0, 3)).toEqual(mid.probabilityHistory);
    expect(end.probability).toEqual({ kind: "win", defending: 0, chasing: 100 });
    expect(end.status).toBe("completed");
    expect(end.innings[1].overs[0]).toMatchObject({ legalBalls: 2, requiredRunRate: 0 });
    const next = await ensureActiveMatchRun(id);
    expect(await getMatchAnalytics(id)).toMatchObject({
      matchRunId: next.id, asOfSequence: end.asOfSequence, probabilityHistory: [], probability: null,
      innings: [{ overs: [] }],
    });
  });

  it("uses Redis within a sequence, invalidates on delivery and rebuilds on read failure", async () => {
    const id = await setup();
    await play(six);
    const read = vi.spyOn(prisma.ball, "findMany");
    const result = await getMatchAnalytics(id);
    expect(await getMatchAnalytics(id)).toEqual(result);
    expect(read).toHaveBeenCalledTimes(1);
    await play(dot);
    read.mockClear();
    const updated = await getMatchAnalytics(id);
    expect(updated.asOfSequence).toBe(2);
    expect(read).toHaveBeenCalledTimes(1);
    vi.spyOn(redisClient, "get").mockRejectedValueOnce(new Error("unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getMatchAnalytics(id)).toEqual(updated);
    expect(warn).toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("returns a tie and no required rate after the final legal ball", async () => {
    const id = await setup();
    await play(six, dot, dot, dot, dot, dot, six, dot, dot, dot, dot, dot);
    const result = await getMatchAnalytics(id);
    expect(result.probability).toEqual({ kind: "tie", defending: 50, chasing: 50 });
    expect(result.innings[1].overs[0].requiredRunRate).toBeNull();
  });

  it("closes the rate series on an early all-out and counts the last wicket in the stand", async () => {
    const id = await setup(2);
    await play(...Array(12).fill(six), ...Array(10).fill(wicket));
    const result = await getMatchAnalytics(id);
    expect(result.probability).toEqual({ kind: "win", defending: 100, chasing: 0 });
    expect(result.innings[1].overs[1]).toMatchObject({ legalBalls: 4, wickets: 4, requiredRunRate: null });
    expect(result.innings[1].partnerships).toHaveLength(10);
    expect(result.innings[1].partnerships[9].legalBalls).toBe(1);
  });
});
