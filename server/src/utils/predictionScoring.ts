import { predictionBucketLabels, type PredictionBucketLabel } from "./predictionBucket.js";

// Adjacent means one bucket away, whether the fan guessed high or low.
export function calculatePredictionPoints(
  predicted: PredictionBucketLabel,
  actual: PredictionBucketLabel,
): 10 | 3 | 0 {
  const distance = Math.abs(predictionBucketLabels.indexOf(predicted) - predictionBucketLabels.indexOf(actual));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
