import { prisma } from "../src/config/prisma.js";
import { settleOverPredictions, voidUnplayedOvers } from "../src/services/predictionSettlement.service.js";

// Optional one-time upgrade for matches played before automatic settlement.
// Only finalized overs and unused windows of closed innings are eligible.
async function backfill(matchId: string) {
  await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { id: true } });
  let after: string | undefined;
  for (;;) {
    const overs = await prisma.over.findMany({
      where: {
        matchId,
        id: after ? { gt: after } : undefined,
        scoredAt: null,
        predictions: { some: { scoredAt: null } },
        OR: [
          { status: "COMPLETED" },
          { status: "UPCOMING", innings: { status: "COMPLETED" } },
        ],
      },
      select: { id: true, status: true, inningsId: true },
      orderBy: { id: "asc" },
      take: 100,
    });
    if (!overs.length) return;
    for (const over of overs) {
      await prisma.$transaction(async (transaction) => {
        if (over.status === "COMPLETED") {
          await settleOverPredictions(transaction, over.id);
        } else {
          await voidUnplayedOvers(transaction, over.inningsId, new Date());
        }
      });
      after = over.id;
    }
  }
}

try {
  const id = process.argv[2]?.trim();
  if (!id) throw new Error("Supply the match ID to upgrade");
  await backfill(id);
  console.log("Historical prediction settlement complete");
} finally {
  await prisma.$disconnect();
}
