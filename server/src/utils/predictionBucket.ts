import { PredictionBucket } from "../generated/prisma/enums.js";

export const predictionBucketLabels = ["0-5", "6-10", "11+"] as const;
export type PredictionBucketLabel = (typeof predictionBucketLabels)[number];

const prismaBucketByLabel = {
  "0-5": PredictionBucket.RUNS_0_TO_5,
  "6-10": PredictionBucket.RUNS_6_TO_10,
  "11+": PredictionBucket.RUNS_11_PLUS,
} as const satisfies Record<PredictionBucketLabel, PredictionBucket>;

const labelByPrismaBucket: Record<PredictionBucket, PredictionBucketLabel> = {
  [PredictionBucket.RUNS_0_TO_5]: "0-5",
  [PredictionBucket.RUNS_6_TO_10]: "6-10",
  [PredictionBucket.RUNS_11_PLUS]: "11+",
};

export function toPrismaPredictionBucket(bucket: PredictionBucketLabel): PredictionBucket {
  return prismaBucketByLabel[bucket];
}

export function toPredictionBucketLabel(bucket: PredictionBucket): PredictionBucketLabel {
  return labelByPrismaBucket[bucket];
}

export function runsToPredictionBucket(runs: number): PredictionBucketLabel {
  if (!Number.isSafeInteger(runs) || runs < 0) {
    throw new RangeError("Runs must be a non-negative safe integer");
  }
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}
