import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { commentaryQueue } from "./commentary.queue.js";

export async function dispatchPendingCommentaryJobs(limit = env.AI_COMMENTARY_QUEUE_MAX_WAITING): Promise<number> {
  const pending = await prisma.commentaryOutbox.findMany({
    where: { status: "PENDING", availableAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  let dispatched = 0;
  for (const job of pending) {
    const jobId = `ai-commentary:${job.matchId}:${job.seq}`;
    await commentaryQueue.add("generate", {
      ballId: job.ballId,
      matchId: job.matchId,
      seq: job.seq,
      outboxId: job.id,
    }, { jobId });

    await prisma.commentaryOutbox.updateMany({
      where: { id: job.id, status: "PENDING" },
      data: { status: "QUEUED" },
    });
    dispatched += 1;
  }
  return dispatched;
}
