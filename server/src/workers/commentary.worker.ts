import type { Job } from "bullmq";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { nextCheck } from "../queue/aiQueue.js";
import { dispatchPendingCommentaryJobs } from "../queue/commentary.dispatch.js";
import { AI_COMMENTARY_QUEUE_NAME, closeCommentaryQueue, type AiCommentaryJobData } from "../queue/commentary.queue.js";
import { generateAiCommentary } from "../services/commentary.service.js";
import { publishCommentaryUpdate } from "../realtime/publisher.js";
import { runStandalone, startWorker } from "./runtime.js";

async function processCommentary(job: Job<AiCommentaryJobData>) {
  const row = await prisma.commentaryOutbox.findUnique({ where: { id: job.data.outboxId } });
  if (!row || row.ballId !== job.data.ballId) throw new Error("Commentary outbox mismatch");
  if (row.status === "COMPLETED" || row.status === "FAILED") return;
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
    await prisma.commentaryOutbox.update({ where: { id: row.id }, data: { status: "COMPLETED" } });
    return;
  }
  const { id } = row;
  const limit = env.AI_COMMENTARY_RETRY_ATTEMPTS;
  const attempts = Math.min(row.attempts + 1, limit);
  const finalAttempt = attempts >= limit || job.attemptsMade + 1 >= (job.opts.attempts ?? limit);
  const claimed = await prisma.$transaction(async (tx) => {
    const result = await tx.commentaryOutbox.updateMany({
      where: { id, status: { in: ["PENDING", "QUEUED", "PROCESSING"] }, attempts: row.attempts },
      data: { status: "PROCESSING", attempts, availableAt: nextCheck() },
    });
    if (!result.count) return false;
    await tx.ball.update({ where: { id: ball.id }, data: { commentaryStatus: "GENERATING" } });
    return true;
  });
  if (!claimed) return;
  const claim = { id, attempts, status: "PROCESSING" as const };
  const innings = ball.over.innings;
  try {
    if (row.attempts >= limit) throw new Error("Retry budget exhausted");
    const oversPerInnings = await prisma.match.findUnique({
      where: { id: ball.matchId },
      select: { oversPerInnings: true },
    });
    const ballsRemaining = Math.max(
      (oversPerInnings?.oversPerInnings ?? 20) * 6 - ball.legalBallsAfter,
      0,
    );
    const recent = await prisma.ball.findMany({
      where: { over: { inningsId: innings.id }, seq: { lte: ball.seq } },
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
    const saved = await prisma.$transaction(async (tx) => {
      const result = await tx.commentaryOutbox.updateMany({
        where: claim, data: { status: "COMPLETED", lastError: null },
      });
      if (!result.count) return false;
      await tx.ball.update({
        where: { id: ball.id },
        data: {
          commentary, commentaryStatus: "GENERATED", commentarySource: "AI",
          commentaryModel: env.GEMINI_MODEL, commentaryUpdatedAt: new Date(),
        },
      });
      return true;
    });
    if (saved) await publishCommentaryUpdate(ball.matchId, innings.matchRunId, ball.seq, commentary, "AI");
  } catch (error) {
    const changed = await prisma.$transaction(async (tx) => {
      const result = await tx.commentaryOutbox.updateMany({
        where: claim,
        data: {
          status: finalAttempt ? "FAILED" : "QUEUED",
          lastError: error instanceof Error ? error.name : "UnknownError",
        },
      });
      if (!result.count) return false;
      await tx.ball.update({
        where: { id: ball.id },
        data: {
          commentaryStatus: finalAttempt ? "FAILED" : "PENDING",
          commentarySource: "DETERMINISTIC", commentaryUpdatedAt: new Date(),
        },
      });
      return true;
    });
    if (changed && finalAttempt && ball.commentary) {
      await publishCommentaryUpdate(ball.matchId, innings.matchRunId, ball.seq, ball.commentary, "DETERMINISTIC");
    }
    throw new Error("Commentary generation failed");
  }
}

export function createCommentaryWorker(options: { concurrency?: number; matchId?: string } = {}) {
  return startWorker(AI_COMMENTARY_QUEUE_NAME, processCommentary,
    () => dispatchPendingCommentaryJobs(100, options.matchId, true),
    options.concurrency ?? env.AI_COMMENTARY_CONCURRENT_JOBS, env.AI_COMMENTARY_QUEUE_RATE_LIMIT);
}

runStandalone(import.meta.url, createCommentaryWorker, closeCommentaryQueue);
