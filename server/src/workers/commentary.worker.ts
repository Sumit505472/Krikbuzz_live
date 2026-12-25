import { Worker, type Job } from "bullmq";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { getGemini } from "../config/ai.js";
import { createCommentaryRedisClient, AI_COMMENTARY_QUEUE_NAME, type AiCommentaryJobData } from "../queue/commentary.queue.js";
import { generateAiCommentary } from "../services/commentary.service.js";
import { publishCommentaryUpdate } from "../realtime/publisher.js";
import { closePublisher } from "../realtime/publisher.js";

export interface CommentaryWorkerOptions {
  concurrency?: number;
  redisUrl?: string;
}

export function createCommentaryWorker(options: CommentaryWorkerOptions = {}) {
  const connection = createCommentaryRedisClient();
  const worker = new Worker<AiCommentaryJobData>(
    AI_COMMENTARY_QUEUE_NAME,
    async (job: Job<AiCommentaryJobData>) => {
      const outbox = await prisma.commentaryOutbox.findUnique({
        where: { id: job.data.outboxId },
      });
      if (!outbox) throw new Error("Commentary outbox row is missing");
      if (outbox.status === "COMPLETED") return;

      const ball = await prisma.ball.findUnique({
        where: { id: job.data.ballId },
        include: {
          batter: { select: { name: true } },
          bowler: { select: { name: true } },
          dismissedPlayer: { select: { name: true } },
          over: {
            select: {
              overNumber: true,
              innings: {
                select: {
                  id: true,
                  matchRunId: true,
                  inningsNumber: true,
                  target: true,
                  battingTeam: { select: { name: true } },
                  bowlingTeam: { select: { name: true } },
                },
              },
            },
          },
        },
      });
      if (!ball) throw new Error("Commentary source ball is missing");

      if (ball.commentaryStatus === "GENERATED" && ball.commentarySource === "AI") {
        await prisma.commentaryOutbox.update({
          where: { id: outbox.id },
          data: { status: "COMPLETED", attempts: { increment: 1 } },
        });
        return;
      }

      await prisma.commentaryOutbox.update({
        where: { id: outbox.id },
        data: { status: "PROCESSING", attempts: { increment: 1 } },
      });
      await prisma.ball.update({
        where: { id: ball.id },
        data: { commentaryStatus: "GENERATING" },
      });

      const oversPerInnings = await prisma.match.findUnique({
        where: { id: ball.matchId },
        select: { oversPerInnings: true },
      });
      const innings = ball.over.innings;
      const ballsRemaining = Math.max(
        (oversPerInnings?.oversPerInnings ?? 20) * 6 - ball.legalBallsAfter,
        0,
      );
      const recent = await prisma.ball.findMany({
        where: { over: { inningsId: innings.id } },
        orderBy: { seq: "desc" },
        take: 12,
        select: {
          seq: true,
          batterRuns: true,
          extraRuns: true,
          isWicket: true,
          scoreAfter: true,
        },
      });

      let model = env.GEMINI_MODEL ?? "unconfigured";
      try {
        model = getGemini().model;
      } catch {
        model = "unconfigured";
      }
      const commentary = await generateAiCommentary({
        matchId: ball.matchId,
        inningsId: innings.id,
        innings: innings.inningsNumber,
        battingTeam: innings.battingTeam.name,
        bowlingTeam: innings.bowlingTeam.name,
        over: ball.over.overNumber,
        deliveryNumber: ball.deliveryNumber,
        batter: ball.batter.name,
        bowler: ball.bowler.name,
        dismissedPlayer: ball.dismissedPlayer?.name ?? null,
        batterRuns: ball.batterRuns,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        isLegal: ball.isLegal,
        isWicket: ball.isWicket,
        score: `${ball.scoreAfter}/${ball.wicketsAfter}`,
        target: innings.target,
        ballsRemaining,
        recentDeliveries: recent.reverse(),
      });

      await prisma.ball.update({
        where: { id: ball.id },
        data: {
          commentary,
          commentaryStatus: "GENERATED",
          commentarySource: "AI",
          commentaryModel: model,
          commentaryUpdatedAt: new Date(),
        },
      });
      await prisma.commentaryOutbox.update({
        where: { id: outbox.id },
        data: { status: "COMPLETED", lastError: null },
      });
      await publishCommentaryUpdate(
        ball.matchId,
        ball.over.innings.matchRunId,
        ball.seq,
        commentary,
        "AI",
      );
    },
    {
      connection,
      concurrency: options.concurrency ?? env.AI_COMMENTARY_CONCURRENT_JOBS,
      limiter: {
        max: env.AI_COMMENTARY_QUEUE_RATE_LIMIT,
        duration: 1_000,
      },
    },
  );

  worker.on("failed", async (job, error) => {
    if (!job) return;
    const attemptsMade = job.attemptsMade + 1;
    console.error(
      `[AI-COMMENTARY] Job failed match=${job.data.matchId} seq=${job.data.seq} attempt=${attemptsMade} (${error.name})`,
    );
    if (attemptsMade >= env.AI_COMMENTARY_RETRY_ATTEMPTS) {
      await prisma.commentaryOutbox.update({
        where: { id: job.data.outboxId },
        data: { status: "FAILED", lastError: error.message.slice(0, 500) },
      }).catch(() => undefined);
      await prisma.ball.update({
        where: { id: job.data.ballId },
        data: {
          commentaryStatus: "FAILED",
          commentarySource: "DETERMINISTIC",
          commentaryUpdatedAt: new Date(),
        },
      }).catch(() => undefined);
    }
  });

  worker.on("error", (error) => {
    console.error(`[AI-COMMENTARY] Worker error (${error.name})`);
  });

  return { worker, connection };
}

export async function closeCommentaryWorker(worker: Worker, connection: Awaited<ReturnType<typeof createCommentaryRedisClient>>): Promise<void> {
  await worker.close();
  await connection.quit();
  await closePublisher();
}

async function runStandaloneWorker(): Promise<void> {
  const runtime = createCommentaryWorker();
  const shutdown = async (signal: string) => {
    console.log(`${signal} received; stopping AI commentary worker`);
    await closeCommentaryWorker(runtime.worker, runtime.connection);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  await import("../queue/commentary.dispatch.js").then(({ dispatchPendingCommentaryJobs }) =>
    dispatchPendingCommentaryJobs(),
  );
  console.log(
    `[AI-COMMENTARY] Worker started concurrency=${env.AI_COMMENTARY_CONCURRENT_JOBS}`,
  );
}

if (import.meta.url === `file://${process.argv[1].replaceAll("\\", "/")}`) {
  void runStandaloneWorker();
}
