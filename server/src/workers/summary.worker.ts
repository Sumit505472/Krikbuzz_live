import { Worker, type Job } from "bullmq";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { createCommentaryRedisClient } from "../queue/commentary.queue.js";
import { AI_SUMMARY_QUEUE_NAME, type SummaryJobData } from "../queue/summary.queue.js";
import { generateSummaryNarrative, buildDeterministicSummary, buildMatchDeterministicSummary } from "../services/summary.service.js";
import { publishSummaryUpdate } from "../realtime/publisher.js";
import { closePublisher } from "../realtime/publisher.js";

export function createSummaryWorker() {
  const connection = createCommentaryRedisClient();
  const worker = new Worker<SummaryJobData>(
    AI_SUMMARY_QUEUE_NAME,
    async (job: Job<SummaryJobData>) => {
      const outbox = await prisma.summaryOutbox.findUnique({
        where: { id: job.data.outboxId },
        include: { summary: true },
      });
      if (!outbox) throw new Error("Summary outbox row is missing");
      if (outbox.status === "COMPLETED") return;

      await prisma.summaryOutbox.update({
        where: { id: outbox.id },
        data: { status: "PROCESSING", attempts: { increment: 1 } },
      });
      await prisma.matchSummary.update({
        where: { id: job.data.summaryId },
        data: { status: "PROCESSING" },
      });

      const deterministic = job.data.type === "MATCH"
        ? await buildMatchDeterministicSummary(job.data.matchId)
        : await buildDeterministicSummary(job.data.matchId, job.data.inningsId ?? undefined);
      let source: "AI" | "DETERMINISTIC" = "DETERMINISTIC";
      let narrative: {
        headline: string;
        overview: string;
        keyHighlights: Array<{ title: string; description: string }>;
        turningPoints: Array<{ eventId: string; description: string }>;
        conclusion: string;
      } = deterministic;
      let model: string | null = null;

      if (env.AI_SUMMARY_ENABLED === "true") {
        try {
          const verifiedEventIds = (deterministic.turningPoints as Array<{ eventId: string }>).map((point) => point.eventId);
          const generated = await generateSummaryNarrative(deterministic, verifiedEventIds);
          narrative = generated;
          source = "AI";
          model = env.GEMINI_MODEL ?? "configured-model";
        } catch (error) {
          const name = error instanceof Error ? error.name : "UnknownError";
          console.warn(`[AI-SUMMARY] Generation fallback match=${job.data.matchId} (${name})`);
        }
      }

      await prisma.matchSummary.update({
        where: { id: job.data.summaryId },
        data: {
          status: "COMPLETED",
          source,
          headline: narrative.headline,
          overview: narrative.overview,
          keyHighlights: narrative.keyHighlights,
          turningPoints: narrative.turningPoints,
          conclusion: narrative.conclusion,
          statistics: deterministic.statistics,
          model,
        },
      });

      if (job.data.type === "MATCH" && job.data.inningsId) {
        await prisma.matchSummary.updateMany({
          where: { matchId: job.data.matchId, type: "INNINGS_2" },
          data: {
            status: "COMPLETED",
            source,
            headline: narrative.headline,
            overview: narrative.overview,
            keyHighlights: narrative.keyHighlights,
            conclusion: narrative.conclusion,
            statistics: deterministic.statistics,
            model,
          },
        });
      }

      await prisma.summaryOutbox.update({
        where: { id: outbox.id },
        data: { status: "COMPLETED", lastError: null },
      });
      await publishSummaryUpdate(
        job.data.matchId,
        job.data.summaryId,
        job.data.type,
        source,
        "COMPLETED",
      );
    },
    {
      connection,
      concurrency: env.AI_SUMMARY_CONCURRENT_JOBS,
      limiter: { max: 1, duration: 1_000 },
    },
  );

  worker.on("failed", async (job, error) => {
    if (!job || job.attemptsMade < env.AI_SUMMARY_RETRY_ATTEMPTS) return;
    try {
      const fallback = job.data.type === "MATCH"
        ? await buildMatchDeterministicSummary(job.data.matchId)
        : await buildDeterministicSummary(job.data.matchId, job.data.inningsId ?? undefined);
      await prisma.matchSummary.update({
        where: { id: job.data.summaryId },
        data: {
          status: "COMPLETED",
          source: "DETERMINISTIC",
          headline: fallback.headline,
          overview: fallback.overview,
          keyHighlights: fallback.keyHighlights,
          turningPoints: fallback.turningPoints,
          conclusion: fallback.conclusion,
          statistics: fallback.statistics,
          model: null,
        },
      });
      await prisma.summaryOutbox.update({
        where: { id: job.data.outboxId },
        data: { status: "FAILED", lastError: error.message.slice(0, 500) },
      });
      await publishSummaryUpdate(job.data.matchId, job.data.summaryId, job.data.type, "DETERMINISTIC", "COMPLETED");
    } catch {
      await prisma.matchSummary.updateMany({
        where: { id: job.data.summaryId },
        data: { status: "FAILED" },
      }).catch(() => undefined);
      await prisma.summaryOutbox.update({
        where: { id: job.data.outboxId },
        data: { status: "FAILED", lastError: error.message.slice(0, 500) },
      }).catch(() => undefined);
    }
  });

  worker.on("error", (error) => {
    console.error(`[AI-SUMMARY] Worker error (${error.name})`);
  });

  return { worker, connection };
}

export async function closeSummaryWorker(worker: Worker, connection: Awaited<ReturnType<typeof createCommentaryRedisClient>>): Promise<void> {
  await worker.close();
  await connection.quit();
  await closePublisher();
}

async function runStandaloneWorker(): Promise<void> {
  const runtime = createSummaryWorker();
  const shutdown = async (signal: string) => {
    console.log(`${signal} received; stopping AI summary worker`);
    await closeSummaryWorker(runtime.worker, runtime.connection);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  await import("../queue/summary.dispatch.js").then(({ dispatchPendingSummaryJobs }) => dispatchPendingSummaryJobs());
  console.log(`[AI-SUMMARY] Worker started concurrency=${env.AI_SUMMARY_CONCURRENT_JOBS}`);
}

if (import.meta.url === `file://${process.argv[1].replaceAll("\\", "/")}`) {
  void runStandaloneWorker();
}
