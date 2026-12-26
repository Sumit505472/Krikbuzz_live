import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import app from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/config/prisma.js";
import { disconnectRedis } from "../../src/config/redis.js";
import { aiJobId } from "../../src/queue/aiQueue.js";
import { closeCommentaryQueue, getCommentaryQueue } from "../../src/queue/commentary.queue.js";
import { closeSummaryQueue, getSummaryQueue } from "../../src/queue/summary.queue.js";
import { dispatchPendingSummaryJobs } from "../../src/queue/summary.dispatch.js";
import { dispatchPendingCommentaryJobs } from "../../src/queue/commentary.dispatch.js";
import { closePublisher } from "../../src/realtime/publisher.js";
import { generateJson } from "../../src/services/ai.service.js";
import { stageSummary } from "../../src/services/summaryOutbox.service.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { createCommentaryWorker } from "../../src/workers/commentary.worker.js";
import { createSummaryWorker } from "../../src/workers/summary.worker.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";

vi.mock("../../src/services/ai.service.js", () => ({ generateJson: vi.fn() }));
const provider = vi.mocked(generateJson);
let fixture: SimulatorFixture;
let matchId: string;
let summaries: ReturnType<typeof createSummaryWorker> | undefined;
let commentary: ReturnType<typeof createCommentaryWorker> | undefined;
const retry = { interval: 50, timeout: 9000 };
const six = { type: "RUNS", batterRuns: 6 } as const;

async function innings() {
  for (let i = 0; i < 6; i++) await simulateNextDelivery(matchId, { delivery: six });
}

async function rows() {
  return prisma.matchSummary.findMany({
    where: { matchId }, include: { outbox: true }, orderBy: [{ asOfSequence: "asc" }, { type: "asc" }],
  });
}

beforeEach(async () => {
  fixture = await createSimulatorFixture({ maxOvers: 1 });
  matchId = fixture.matchId;
  env.AI_SUMMARY_ENABLED = "true";
  env.AI_SUMMARY_RETRY_ATTEMPTS = 2;
  env.AI_COMMENTARY_ENABLED = "true";
  env.AI_COMMENTARY_MODE = "ALL_EVENTS";
  env.AI_COMMENTARY_RETRY_ATTEMPTS = 2;
  env.GEMINI_MODEL = "mock-gemini";
  provider.mockReset().mockImplementation(async ({ contents }) => {
    const { context } = JSON.parse(contents);
    return context ? { turningPoints: [], conclusion: context.conclusion,
      headline: "Verified run", overview: "Mock summary", keyHighlights: [{ title: "Score", description: "Verified" }],
    } : { commentary: "Mock delivery" };
  });
});
afterEach(async () => {
  try {
    await Promise.all([commentary?.close(), summaries?.close()]);
    commentary = summaries = undefined;
  } finally {
    await deleteSimulatorFixture(fixture);
  }
});
afterAll(async () => {
  await Promise.all([closeCommentaryQueue(), closeSummaryQueue(), closePublisher(), disconnectRedis(), prisma.$disconnect()]);
});

describe("AI pipelines with real Redis and PostgreSQL", () => {
  it("grounds assistant answers and provider failures in the current simulator run", async () => {
    await innings();
    await innings();
    await ensureActiveMatchRun(matchId);
    await simulateNextDelivery(matchId, { delivery: six });
    const ask = (question: string) => request(app).post(`/api/matches/${matchId}/ai/ask`).send({ question }).expect(200);
    const score = await ask("What is the current score?");
    expect(score.body).toMatchObject({ source: "DETERMINISTIC", asOfSequence: 13 });
    expect(provider).not.toHaveBeenCalled();
    provider.mockResolvedValueOnce({
      answer: "The innings has just started.", category: "MATCH_ANALYSIS",
      evidence: [{ label: "Score", value: "999" }], isAnalysis: true,
    });
    const analysis = await ask("Analyse the match situation");
    expect(analysis.body.source).toBe("AI");
    expect(analysis.body.evidence).toContainEqual(expect.objectContaining({ value: "6/0" }));
    expect(JSON.parse(provider.mock.calls[0][0].contents).lastSixDeliveries).toEqual([
      expect.objectContaining({ seq: 13 }),
    ]);
    provider.mockRejectedValueOnce(new Error("provider down"));
    const failed = await ask("Explain the pressure in this match");
    expect(failed.body.answer).toContain("temporarily unavailable");
    expect(failed.body.evidence).toEqual(analysis.body.evidence);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("keeps ordinary key-mode deliveries deterministic and queues only eligible balls", async () => {
    env.AI_COMMENTARY_MODE = "KEY_EVENTS";
    const dot = await simulateNextDelivery(matchId, { delivery: { type: "RUNS", batterRuns: 0 } });
    expect(dot.event).toMatchObject({ commentarySource: "DETERMINISTIC", commentaryStatus: "GENERATED" });
    expect(dot.event.commentary).toBeTruthy();
    await simulateNextDelivery(matchId, { delivery: six });
    env.AI_COMMENTARY_MODE = "OFF";
    await simulateNextDelivery(matchId, { delivery: six });
    expect(await prisma.commentaryOutbox.findMany({ where: { matchId }, select: { seq: true } })).toEqual([{ seq: 2 }]);
    expect(provider).not.toHaveBeenCalled();
  });

  it("returns only the official answer field on the public challenge route", async () => {
    await innings();
    const ask = (question: string) => request(app).post(`/api/matches/${matchId}/ask`).send({ question });
    expect((await ask("Who is the top scorer?").expect(200)).body).toEqual({ answer: expect.stringContaining("36 runs") });
    await ask("").expect(400);
  });

  it("rejects fabricated figures before caching model prose", async () => {
    await innings();
    provider.mockResolvedValue({ answer: "They need 999 runs.", category: "MATCH_ANALYSIS", evidence: [], isAnalysis: true });
    for (let i = 0; i < 2; i++) {
      const result = await request(app).post(`/api/matches/${matchId}/ai/ask`).send({ question: "Analyse the match situation" }).expect(200);
      expect(result.body.answer).not.toContain("999");
      expect(result.body.source).toBe("DETERMINISTIC");
    }
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("reproduces the prohibited ID and generates stable, distinct colon-free keys", async () => {
    const queue = getSummaryQueue();
    await expect(queue.add("invalid", {
      matchId, type: "MATCH", inningsId: null, summaryId: "summary", outboxId: "outbox", asOfSequence: 1,
    }, { jobId: "ai-summary:demo:MATCH:match:summary" })).rejects.toThrow("Custom Id cannot contain :");
    const keys = ["a:b", "a-b", "a_b", "123", "a/b"].flatMap((id) =>
      [aiJobId("summary", id), aiJobId("commentary", id)]);
    expect(keys.every((id) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(id))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    expect(aiJobId("summary", "a:b")).toBe(keys[0]);
    expect(() => aiJobId("summary", "")).toThrow();
  });

  it("deduplicates racing producers and skips already completed summaries", async () => {
    await innings();
    const [row] = await rows();
    await Promise.all([dispatchPendingSummaryJobs(10, matchId), dispatchPendingSummaryJobs(10, matchId)]);
    const jobs = await getSummaryQueue().getJobs(["waiting"]);
    expect(jobs.filter((job) => job.data.summaryId === row.id)).toHaveLength(1);
    expect(jobs.find((job) => job.data.summaryId === row.id)?.data.asOfSequence).toBe(6);
    summaries = createSummaryWorker(matchId);
    await vi.waitFor(async () => expect((await rows())[0].status).toBe("COMPLETED"), retry);
    await expect(dispatchPendingSummaryJobs(10, matchId, true)).resolves.toBe(0);
    expect(provider).toHaveBeenCalledTimes(1);
    expect((await rows())[0].keyHighlights).toHaveLength(3);
    expect((await rows())[0]).toMatchObject({ source: "AI", outbox: { attempts: 1, status: "COMPLETED" } });
  }, 12000);

  it("restores an interrupted old run and missing second-innings outbox after restart", async () => {
    env.AI_SUMMARY_ENABLED = "false";
    await innings();
    await innings();
    const [first, second, final] = await rows();
    await prisma.matchSummary.update({
      where: { id: first.id }, data: { status: "PROCESSING", outbox: { update: { status: "PROCESSING", attempts: 1 } } },
    });
    // Recreate the old nullable final record without touching any user data.
    await prisma.matchSummary.update({
      where: { id: final.id }, data: { inningsId: null, outbox: { update: { inningsId: null } } },
    });
    await prisma.summaryOutbox.delete({ where: { summaryId: second.id } });
    await ensureActiveMatchRun(matchId);
    await simulateNextDelivery(matchId, { delivery: { type: "RUNS", batterRuns: 0 } });
    summaries = createSummaryWorker(matchId);
    await vi.waitFor(async () => {
      const results = await rows();
      expect(results).toHaveLength(3);
      expect(results.every((r) => r.status === "COMPLETED" && r.outbox?.status === "COMPLETED")).toBe(true);
      expect(results[0].outbox?.attempts).toBe(2);
      expect(results[0].headline).toContain("36/0");
      expect(results[2].headline).toBe("Match tied");
    }, retry);
    await summaries.close();
    summaries = createSummaryWorker(matchId);
    await summaries.ready;
    expect((await rows()).map((s) => s.outbox?.attempts)).toEqual([2, 1, 1]);
    const response = await request(app).get(`/api/matches/${matchId}/summaries`).expect(200);
    expect(response.body.summaries[2]).toMatchObject({ type: "MATCH", inningsId: null });
    expect(response.body.summaries[0].matchRunId).toBeTruthy();
    expect(response.body.summaries[2].matchRunId).toBe(response.body.summaries[0].matchRunId);
    expect(provider).not.toHaveBeenCalled();
  }, 15000);

  it("retries a failed provider within the budget then commits a deterministic summary", async () => {
    provider.mockRejectedValue(new Error("provider down"));
    await innings();
    summaries = createSummaryWorker(matchId);
    await vi.waitFor(async () => {
      const [row] = await rows();
      expect(row).toMatchObject({ status: "COMPLETED", source: "DETERMINISTIC", model: null,
        outbox: { status: "COMPLETED", attempts: 2 } });
      expect(row.keyHighlights).toHaveLength(3);
    }, retry);
    expect(provider).toHaveBeenCalledTimes(2);
  }, 12000);

  it("settles a stranded legacy claim with an exhausted budget and a retained Redis job", async () => {
    await innings();
    summaries = createSummaryWorker(matchId);
    await vi.waitFor(async () => expect((await rows())[0].status).toBe("COMPLETED"), retry);
    await summaries.close();
    const [first] = await rows();
    const job = await getSummaryQueue().getJob(aiJobId("summary", first.outbox!.id));
    expect(await job?.getState()).toBe("completed");
    // Simulate older non-atomic writes on this fixture. There is no persisted
    // narrative for the finished Redis job, and no provider attempts left.
    await prisma.matchSummary.update({
      where: { id: first.id },
      data: { status: "PROCESSING", headline: null, overview: null, outbox: { update: { attempts: 2 } } },
    });
    summaries = createSummaryWorker(matchId);
    await vi.waitFor(async () => expect((await rows())[0]).toMatchObject({
      status: "COMPLETED", source: "DETERMINISTIC", outbox: { status: "COMPLETED", attempts: 2 },
    }), retry);
    expect(provider).toHaveBeenCalledTimes(1);
  }, 12000);

  it("keeps both final summaries when the simulator loops and staging repeats", async () => {
    await innings();
    await innings();
    await ensureActiveMatchRun(matchId);
    await innings();
    await innings();
    const results = await rows();
    expect(results.map((row) => row.type)).toEqual([
      "INNINGS_1", "INNINGS_2", "MATCH", "INNINGS_1", "INNINGS_2", "MATCH",
    ]);
    const final = results[5];
    expect(final.inningsId).toBe(results[4].inningsId);
    expect(final.inningsId).not.toBe(results[2].inningsId);
    await prisma.$transaction((tx) => stageSummary(tx, matchId, final.inningsId!, "MATCH", final.asOfSequence));
    expect(await rows()).toEqual(results);
    expect(await prisma.summaryOutbox.count({ where: { matchId } })).toBe(6);
    const response = await request(app).get(`/api/matches/${matchId}/innings/${final.inningsId}/summary`).expect(200);
    expect(response.body).toMatchObject({ id: results[4].id, type: "INNINGS_2" });
  });

  it("resumes a delayed commentary retry on a replacement worker and keeps later balls out of context", async () => {
    provider.mockRejectedValueOnce(new Error("transient"));
    await simulateNextDelivery(matchId, { delivery: six });
    await simulateNextDelivery(matchId, { delivery: six });
    await dispatchPendingCommentaryJobs(10, matchId);
    commentary = createCommentaryWorker({ matchId, concurrency: 1 });
    await vi.waitFor(async () => expect(await getCommentaryQueue().getDelayedCount()).toBeGreaterThan(0), retry);
    await commentary.close();
    commentary = createCommentaryWorker({ matchId });
    await vi.waitFor(async () => expect(await prisma.commentaryOutbox.count({
      where: { matchId, status: "COMPLETED" },
    })).toBe(2), retry);
    expect(provider).toHaveBeenCalledTimes(3);
    const contexts = provider.mock.calls.map(([args]) => JSON.parse(args.contents));
    expect(contexts.find((c) => c.deliveryNumber === 1).recentDeliveries).toHaveLength(1);
    expect(contexts.every(c => c.recentDeliveries.length === 1)).toBe(true);
    expect(await prisma.ball.count({ where: { matchId, commentarySource: "AI" } })).toBe(2);
  }, 12000);

  it("reuses a retained legacy commentary job only for its own outbox", async () => {
    await simulateNextDelivery(matchId, { delivery: six });
    const { id, ballId, seq } = await prisma.commentaryOutbox.findFirstOrThrow({ where: { matchId } });
    const queue = getCommentaryQueue();
    // BullMQ 6 accepts the old three-part form for legacy repeatable jobs.
    await queue.add("generate", { matchId, ballId, seq, outboxId: id }, { jobId: `ai-commentary:${matchId}:${seq}` });
    await dispatchPendingCommentaryJobs(10, matchId, true);
    expect(await queue.getJob(aiJobId("commentary", id))).toBeUndefined();
    commentary = createCommentaryWorker({ matchId });
    await vi.waitFor(async () => expect(await prisma.commentaryOutbox.findUnique({ where: { id } }))
      .toMatchObject({ status: "COMPLETED", attempts: 1 }), retry);
    expect(provider).toHaveBeenCalledTimes(1);
  }, 12000);

  it("keeps the original commentary on permanent failure and bounds retries", async () => {
    provider.mockRejectedValue(new Error("provider down"));
    const { event } = await simulateNextDelivery(matchId, { delivery: six });
    commentary = createCommentaryWorker({ matchId });
    await vi.waitFor(async () => expect(await prisma.ball.findFirst({ where: { matchId } }))
      .toMatchObject({ commentary: event.commentary, commentaryStatus: "FAILED", commentarySource: "DETERMINISTIC" }), retry);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(await dispatchPendingCommentaryJobs(10, matchId, true)).toBe(0);
  }, 12000);
});
