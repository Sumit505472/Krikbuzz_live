import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { aiJobId, dispatchFilter, nextCheck, reuseJob } from "./aiQueue.js";
import { getCommentaryQueue } from "./commentary.queue.js";

export async function dispatchPendingCommentaryJobs(
  limit = env.AI_COMMENTARY_QUEUE_MAX_WAITING, matchId?: string, recover = false,
) {
  const rows = await prisma.commentaryOutbox.findMany({
    where: { matchId, ...dispatchFilter(recover) },
    orderBy: { availableAt: "asc" }, take: limit,
  });
  let dispatched = 0;
  for (const row of rows) {
    const { id, matchId, ballId, seq } = row;
    const jobId = aiJobId("commentary", id);
    const queue = getCommentaryQueue();
    // Older versions generated a three-part ID accepted by BullMQ's legacy
    // repeatable-job exception. Only reuse it if it belongs to this exact row.
    const legacy = await queue.getJob(`ai-commentary:${matchId}:${seq}`);
    const claim = { id, status: row.status, attempts: row.attempts };
    const existingJob = legacy?.data.outboxId === id ? legacy : recover ? await queue.getJob(jobId) : undefined;
    const exists = await reuseJob(existingJob, async () =>
      await prisma.commentaryOutbox.count({ where: claim }) > 0);
    if (!exists) {
      await queue.add("generate", { ballId, matchId, seq, outboxId: id }, { jobId });
    }
    const updated = await prisma.commentaryOutbox.updateMany({
      where: claim,
      data: { status: row.status === "PROCESSING" && exists ? "PROCESSING" : "QUEUED", availableAt: nextCheck() },
    });
    if (!exists) dispatched += updated.count;
  }
  return dispatched;
}
