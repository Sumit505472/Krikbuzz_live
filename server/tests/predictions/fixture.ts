import { randomUUID } from "node:crypto";
import { afterAll, onTestFinished } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import type { DeliveryOutcome } from "../../src/cricket/types.js";
import { submitPrediction } from "../../src/services/prediction.service.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { generateToken } from "../../src/utils/jwt.js";
import type { PredictionBucketLabel } from "../../src/utils/predictionBucket.js";
import { createSimulatorFixture, deleteSimulatorFixture } from "../simulator/fixture.js";

export const dot = { type: "RUNS", batterRuns: 0 } as const;

export async function predictionFixture(maxOvers = 3, count = 1) {
  const match = await createSimulatorFixture({ maxOvers });
  const fans = Array.from({ length: count }, (_, index) => {
    const id = `${match.matchId}-${String(index).padStart(4, "0")}`;
    return { id, name: `Fan ${index}`, email: `${randomUUID()}@example.test`, passwordHash: "unused" };
  });
  onTestFinished(async () => {
    await deleteSimulatorFixture(match);
    await prisma.user.deleteMany({ where: { id: { in: fans.map((fan) => fan.id) } } });
  });
  await prisma.user.createMany({ data: fans });
  const over = await prisma.over.findFirstOrThrow({ where: { inningsId: match.inningsId } });
  return {
    ...match, fans, overId: over.id,
    url: `/api/matches/${match.matchId}`,
    auth: (fan = 0) => `Bearer ${generateToken(fans[fan].id)}`,
    predict: (bucket: PredictionBucketLabel, fan = 0, over = 1, innings = 1) =>
      submitPrediction(match.matchId, fans[fan].id, { bucket, over, innings }),
    play: async (times: number, delivery: DeliveryOutcome = dot) => {
      for (let n = 0; n < times; n++) await simulateNextDelivery(match.matchId, { delivery });
    },
  };
}

afterAll(async () => { await prisma.$disconnect(); });
