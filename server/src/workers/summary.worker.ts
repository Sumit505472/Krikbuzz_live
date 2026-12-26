import type { Job } from "bullmq";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { nextCheck, outboxStart } from "../queue/aiQueue.js";
import { dispatchPendingSummaryJobs } from "../queue/summary.dispatch.js";
import { AI_SUMMARY_QUEUE_NAME, closeSummaryQueue, type SummaryJobData } from "../queue/summary.queue.js";
import {
  generateSummaryNarrative, buildDeterministicSummary, buildMatchDeterministicSummary, type SummaryNarrative,
} from "../services/summary.service.js";
import { publishSummaryUpdate } from "../realtime/publisher.js";
import { runStandalone, startWorker } from "./runtime.js";

async function processSummary(job: Job<SummaryJobData>) {
  const row = await prisma.summaryOutbox.findUnique({
    where: { id: job.data.outboxId }, include: { summary: true },
  });
  if (!row || row.summaryId !== job.data.summaryId) throw new Error("Summary outbox mismatch");
  if (outboxStart && row.summary.createdAt < outboxStart) return;
  if (row.status === "COMPLETED" || row.status === "FAILED") return;
  if (row.summary.status === "COMPLETED") {
    await prisma.summaryOutbox.update({ where: { id: row.id }, data: { status: "COMPLETED" } });
    return;
  }

  const { id, summaryId, matchId, type, inningsId, summary } = row;
  const limit = env.AI_SUMMARY_RETRY_ATTEMPTS;
  const attempts = Math.min(row.attempts + 1, limit);
  const finalAttempt = attempts >= limit || job.attemptsMade + 1 >= (job.opts.attempts ?? limit);
  const claimed = await prisma.$transaction(async (tx) => {
    const result = await tx.summaryOutbox.updateMany({
      where: { id, status: { in: ["PENDING", "QUEUED", "PROCESSING"] }, attempts: row.attempts },
      data: { status: "PROCESSING", attempts, availableAt: nextCheck() },
    });
    if (!result.count) return false;
    await tx.matchSummary.update({ where: { id: summaryId }, data: { status: "PROCESSING" } });
    return true;
  });
  if (!claimed) return;

  const claim = { id, attempts, status: "PROCESSING" as const };
  try {
    const facts = type === "MATCH"
      ? await buildMatchDeterministicSummary(matchId, summary.asOfSequence)
      : await buildDeterministicSummary(matchId, inningsId ?? undefined);
    let narrative: SummaryNarrative = facts;
    let source: "AI" | "DETERMINISTIC" = "DETERMINISTIC";
    let lastError: string | null = null;
    if (env.AI_SUMMARY_ENABLED === "true" && row.attempts < limit) {
      try {
        narrative = await generateSummaryNarrative(facts, facts.turningPoints.map((p) => p.eventId));
        source = "AI";
      } catch (error) {
        if (!finalAttempt) throw error;
        lastError = "Provider failed. Deterministic summary saved.";
        console.warn(`[AI-SUMMARY] Fallback for ${summaryId} after ${attempts} attempts`);
      }
    }
    const saved = await prisma.$transaction(async (tx) => {
      const result = await tx.summaryOutbox.updateMany({
        where: claim, data: { status: "COMPLETED", lastError },
      });
      if (!result.count) return false;
      await tx.matchSummary.update({
        where: { id: summaryId },
        data: {
          status: "COMPLETED", source,
          headline: narrative.headline, overview: narrative.overview,
          keyHighlights: type !== "MATCH" && narrative.keyHighlights.length !== 3
            ? facts.keyHighlights : narrative.keyHighlights,
          turningPoints: narrative.turningPoints,
          conclusion: narrative.conclusion, statistics: facts.statistics,
          model: source === "AI" ? env.GEMINI_MODEL : null,
        },
      });
      return true;
    });
    if (saved) await publishSummaryUpdate(matchId, summaryId, type, source, "COMPLETED");
  } catch (error) {
    const changed = await prisma.$transaction(async (tx) => {
      const result = await tx.summaryOutbox.updateMany({
        where: claim, data: {
          status: finalAttempt ? "FAILED" : "QUEUED",
          lastError: error instanceof Error ? error.name : "UnknownError",
        },
      });
      if (!result.count) return false;
      await tx.matchSummary.update({
        where: { id: summaryId }, data: { status: finalAttempt ? "FAILED" : "PENDING" },
      });
      return true;
    });
    if (changed && finalAttempt) await publishSummaryUpdate(matchId, summaryId, type, "DETERMINISTIC", "FAILED");
    throw new Error("Summary processing failed");
  }
}

export function createSummaryWorker(matchId?: string) {
  return startWorker(AI_SUMMARY_QUEUE_NAME, processSummary,
    () => dispatchPendingSummaryJobs(100, matchId, true), env.AI_SUMMARY_CONCURRENT_JOBS, 1);
}

runStandalone(import.meta.url, createSummaryWorker, closeSummaryQueue);
