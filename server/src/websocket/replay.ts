import { prisma } from "../config/prisma.js";
import {
  deliverySelect, serializeDelivery, type SerializedDelivery,
} from "../services/delivery.serializer.js";
import { withTimeout } from "../utils/withTimeout.js";
import type { BallFrame } from "./types.js";

export function encodeBall(ball: SerializedDelivery): BallFrame {
  const payload = JSON.stringify(ball);
  return { seq: ball.seq, matchRunId: ball.matchRunId, payload, bytes: Buffer.byteLength(payload) };
}

export async function readHighWaterMark(matchId: string): Promise<number> {
  const match = await withTimeout(
    prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { currentSeq: true } }),
    5_000, "Replay boundary timed out",
  );
  return match.currentSeq;
}

export async function readReplayBatch(matchId: string, after: number, through: number) {
  const rows = await prisma.ball.findMany({
    where: { matchId, seq: { gt: after, lte: through } },
    orderBy: { seq: "asc" },
    take: through - after,
    select: deliverySelect,
  });
  return rows.map((row) => encodeBall(serializeDelivery(row)));
}

// Share immutable, encoded pages only while the same range is being fetched.
export function createReplayReader(batchSize: number, readBatch = readReplayBatch) {
  const inFlight = new Map<string, Promise<BallFrame[]>>();

  return (matchId: string, after: number, boundary: number) => {
    const through = Math.min(boundary, after + batchSize);
    const key = `${matchId}:${after}:${through}`;
    const existing = inFlight.get(key);
    if (existing) return existing;

    const page = withTimeout(
      readBatch(matchId, after, through), 5_000, "Replay page timed out",
    ).finally(() => inFlight.delete(key));
    inFlight.set(key, page);
    return page;
  };
}

export type ReplayReader = ReturnType<typeof createReplayReader>;
