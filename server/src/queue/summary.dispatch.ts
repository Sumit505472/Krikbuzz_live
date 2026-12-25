import { prisma } from "../config/prisma.js";
import { summaryQueue } from "./summary.queue.js";

export async function dispatchPendingSummaryJobs(limit = 500): Promise<number> {
  const pending = await prisma.summaryOutbox.findMany({
    where: { status: "PENDING", availableAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let dispatched = 0;
  for (const job of pending) {
    const inningsKey = job.inningsId ?? "match";
    await summaryQueue.add("generate-summary", {
      summaryId: job.summaryId,
      outboxId: job.id,
      matchId: job.matchId,
      inningsId: job.inningsId,
      type: job.type,
      asOfSequence: 0,
    }, { jobId: `ai-summary:${job.matchId}:${job.type}:${inningsKey}:${job.summaryId}` });
    await prisma.summaryOutbox.updateMany({
      where: { id: job.id, status: "PENDING" },
      data: { status: "QUEUED" },
    });
    dispatched += 1;
  }
  return dispatched;
}
