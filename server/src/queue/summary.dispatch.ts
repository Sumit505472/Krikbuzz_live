import { prisma } from "../config/prisma.js";
import { repairSummaryOutboxes } from "../services/summaryOutbox.service.js";
import { aiJobId, dispatchFilter, nextCheck, reuseJob } from "./aiQueue.js";
import { getSummaryQueue } from "./summary.queue.js";

export async function dispatchPendingSummaryJobs(limit = 100, matchId?: string, recover = false) {
  if (recover) await repairSummaryOutboxes(matchId);
  const rows = await prisma.summaryOutbox.findMany({
    where: { matchId, ...dispatchFilter(recover) },
    include: { summary: { select: { asOfSequence: true, status: true } } },
    orderBy: { availableAt: "asc" }, take: limit,
  });
  let dispatched = 0;
  for (const row of rows) {
    const { id, matchId, summaryId, type, inningsId, summary } = row;
    if (summary.status === "COMPLETED") {
      await prisma.summaryOutbox.update({ where: { id }, data: { status: "COMPLETED" } });
      continue;
    }
    const queue = getSummaryQueue();
    const jobId = aiJobId("summary", id);
    const claim = { id, status: row.status, attempts: row.attempts };
    const exists = recover && await reuseJob(await queue.getJob(jobId), async () =>
      await prisma.summaryOutbox.count({
        where: { ...claim, summary: { status: { in: ["PENDING", "PROCESSING"] } } },
      }) > 0);
    if (!exists) {
      await queue.add("generate-summary", {
        summaryId, outboxId: id, matchId, inningsId, type, asOfSequence: summary.asOfSequence,
      }, { jobId });
    }
    // A fast worker may already have claimed or completed this row.
    const updated = await prisma.summaryOutbox.updateMany({
      where: claim,
      data: { status: row.status === "PROCESSING" && exists ? "PROCESSING" : "QUEUED", availableAt: nextCheck() },
    });
    if (!exists) dispatched += updated.count;
  }
  return dispatched;
}
