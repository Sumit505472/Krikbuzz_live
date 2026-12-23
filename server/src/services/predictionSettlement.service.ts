import { Prisma } from "../generated/prisma/client.js";
import {
  predictionBucketLabels, runsToPredictionBucket, toPrismaPredictionBucket,
} from "../utils/predictionBucket.js";
import { calculatePredictionPoints } from "../utils/predictionScoring.js";

type Transaction = Prisma.TransactionClient;

export async function settleOverPredictions(
  transaction: Transaction,
  overId: string,
  settledAt = new Date(),
): Promise<boolean> {
  // The delivery already holds FOR UPDATE. This conditional claim also serializes
  // independent attempts and rolls back with the points if either write fails.
  const [over] = await transaction.$queryRaw<Array<{ totalRuns: number; legalBalls: number }>>`
    UPDATE "Over" SET "scoredAt" = ${settledAt}
    WHERE id = ${overId} AND status = 'COMPLETED' AND "scoredAt" IS NULL
    RETURNING "totalRuns", "legalBalls"
  `;
  if (!over) return false;

  // Only a full over has a bucket. Finalized null points mean void, distinct
  // from a scored miss (zero) and a pending pick (no timestamp).
  let points = Prisma.sql`NULL`;
  if (over.legalBalls === 6) {
    const actual = runsToPredictionBucket(over.totalRuns);
    const cases = predictionBucketLabels.map((bucket) =>
      Prisma.sql`WHEN ${toPrismaPredictionBucket(bucket)}::"PredictionBucket"
                 THEN ${calculatePredictionPoints(bucket, actual)}::int`,
    );
    points = Prisma.sql`CASE bucket ${Prisma.join(cases, " ")} END`;
  }

  await transaction.$executeRaw`
    UPDATE "Prediction" SET points = ${points}, "scoredAt" = ${settledAt}
    WHERE "overId" = ${overId} AND "scoredAt" IS NULL
  `;
  return true;
}

export async function voidUnplayedOvers(
  transaction: Transaction,
  inningsId: string,
  settledAt: Date,
): Promise<void> {
  // Preserve the unplayed over's UPCOMING status and null start/completion times.
  await transaction.$executeRaw`
    WITH unused AS (
      UPDATE "Over" SET "scoredAt" = ${settledAt}
      WHERE "inningsId" = ${inningsId} AND status = 'UPCOMING' AND "scoredAt" IS NULL
      RETURNING id
    )
    UPDATE "Prediction" SET points = NULL, "scoredAt" = ${settledAt}
    WHERE "overId" IN (SELECT id FROM unused) AND "scoredAt" IS NULL
  `;
}
