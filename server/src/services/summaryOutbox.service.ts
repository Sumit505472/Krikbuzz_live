import { outboxStart } from "../queue/aiQueue.js";
import { prisma } from "../config/prisma.js";
import type { Prisma, SummaryType } from "../generated/prisma/client.js";

export async function stageSummary(
  tx: Prisma.TransactionClient,
  matchId: string,
  inningsId: string,
  type: SummaryType,
  asOfSequence: number,
) {
  // The second innings is a stable run-specific key for MATCH. PostgreSQL
  // otherwise permits multiple NULLs in the existing composite unique index.
  const key = { matchId, inningsId, type };
  const summary = await tx.matchSummary.upsert({
    where: { matchId_type_inningsId: key },
    create: { ...key, asOfSequence },
    update: {},
    select: { id: true, status: true },
  });
  if (summary.status === "COMPLETED") return;
  await tx.summaryOutbox.upsert({
    where: { summaryId: summary.id },
    create: { ...key, summaryId: summary.id },
    update: {},
  });
}

// Earlier scoring versions omitted the second innings outbox and reused a
// single nullable MATCH row. Preserve its ID and resolve its run by sequence.
export async function repairSummaryOutboxes(matchId?: string) {
  const period = outboxStart && { createdAt: { gte: outboxStart } };
  // Old workers wrote these statuses separately. Keep the persisted attempt
  // count so an exhausted job can only produce the deterministic fallback.
  await prisma.summaryOutbox.updateMany({
    where: {
      ...period, matchId, status: { in: ["COMPLETED", "FAILED"] },
      summary: { status: { in: ["PENDING", "PROCESSING"] } },
    },
    data: { status: "PENDING", availableAt: new Date() },
  });
  const missing = await prisma.matchSummary.findMany({
    where: { ...period, matchId, status: { in: ["PENDING", "PROCESSING"] }, outbox: null },
    orderBy: { createdAt: "asc" }, take: 100,
    select: { id: true, matchId: true, inningsId: true, type: true, asOfSequence: true },
  });
  for (const row of missing) {
    await prisma.$transaction(async (tx) => {
      const { id, matchId, inningsId, type, asOfSequence } = row;
      await tx.summaryOutbox.upsert({
        where: { summaryId: id },
        create: { summaryId: id, matchId, inningsId, type },
        update: {},
      });
      if (type === "INNINGS_2" && inningsId) {
        const final = await tx.matchSummary.findFirst({
          where: { matchId, type: "MATCH", asOfSequence },
          select: { id: true },
        });
        if (!final) await stageSummary(tx, matchId, inningsId, "MATCH", asOfSequence);
      }
    });
  }
}
