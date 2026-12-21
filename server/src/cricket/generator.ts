import type { BatterRuns, DeliveryOutcome } from "./types.js";

export type DeliveryWeightKey =
  | "DOT"
  | "SINGLE"
  | "DOUBLE"
  | "TRIPLE"
  | "FOUR"
  | "SIX"
  | "WICKET"
  | "WIDE"
  | "NO_BALL";

export type DeliveryWeights = Readonly<Record<DeliveryWeightKey, number>>;
export type DeliveryWeightOverrides = Partial<DeliveryWeights>;
export type RandomSource = () => number;

export interface GenerateDeliveryOptions {
  weights?: DeliveryWeightOverrides;
  rng?: RandomSource;
}

export const DEFAULT_DELIVERY_WEIGHTS: DeliveryWeights = Object.freeze({
  DOT: 30,
  SINGLE: 32,
  DOUBLE: 10,
  TRIPLE: 2,
  FOUR: 11,
  SIX: 6,
  WICKET: 5,
  WIDE: 3,
  NO_BALL: 1,
});

const WEIGHT_KEYS: readonly DeliveryWeightKey[] = [
  "DOT",
  "SINGLE",
  "DOUBLE",
  "TRIPLE",
  "FOUR",
  "SIX",
  "WICKET",
  "WIDE",
  "NO_BALL",
];

const BATTER_RUNS_BY_OUTCOME = {
  DOT: 0,
  SINGLE: 1,
  DOUBLE: 2,
  TRIPLE: 3,
  FOUR: 4,
  SIX: 6,
} as const satisfies Readonly<Record<string, BatterRuns>>;

const BATTER_RUN_KEYS = [
  "DOT",
  "SINGLE",
  "DOUBLE",
  "TRIPLE",
  "FOUR",
  "SIX",
] as const satisfies readonly DeliveryWeightKey[];

function readRandomValue(rng: RandomSource): number {
  const value = rng();

  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("RNG must return a finite number in [0, 1)");
  }

  return value;
}

function resolveWeights(overrides: DeliveryWeightOverrides = {}): DeliveryWeights {
  for (const key of Object.keys(overrides)) {
    if (!Object.hasOwn(DEFAULT_DELIVERY_WEIGHTS, key)) {
      throw new TypeError(`Unknown delivery weight: ${key}`);
    }
  }

  const weights = { ...DEFAULT_DELIVERY_WEIGHTS, ...overrides };
  let total = 0;

  for (const key of WEIGHT_KEYS) {
    const weight = weights[key];

    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
      throw new RangeError(`${key} weight must be a non-negative finite number`);
    }

    total += weight;
  }

  if (!Number.isFinite(total) || total <= 0) {
    throw new RangeError("At least one delivery weight must be greater than zero");
  }

  return weights;
}

function selectWeightedKey<T extends DeliveryWeightKey>(
  keys: readonly T[],
  weights: DeliveryWeights,
  rng: RandomSource,
): T {
  const total = keys.reduce((sum, key) => sum + weights[key], 0);

  if (!Number.isFinite(total) || total <= 0) {
    throw new RangeError("Weighted selection requires a positive total weight");
  }

  const threshold = readRandomValue(rng) * total;
  let cumulativeWeight = 0;
  let lastPositiveKey: T | undefined;

  for (const key of keys) {
    const weight = weights[key];

    if (weight === 0) {
      continue;
    }

    cumulativeWeight += weight;
    lastPositiveKey = key;

    if (threshold < cumulativeWeight) {
      return key;
    }
  }

  if (lastPositiveKey === undefined) {
    throw new RangeError("Weighted selection has no positive outcomes");
  }

  return lastPositiveKey;
}

export function generateDelivery(
  options: GenerateDeliveryOptions = {},
): DeliveryOutcome {
  const rng = options.rng ?? Math.random;
  const weights = resolveWeights(options.weights);
  const outcome = selectWeightedKey(WEIGHT_KEYS, weights, rng);

  if (outcome === "WICKET") {
    return { type: "WICKET" };
  }

  if (outcome === "WIDE") {
    return { type: "WIDE" };
  }

  if (outcome === "NO_BALL") {
    const batterRunWeightTotal = BATTER_RUN_KEYS.reduce(
      (sum, key) => sum + weights[key],
      0,
    );

    if (batterRunWeightTotal === 0) {
      return { type: "NO_BALL" };
    }

    const batterRunsOutcome = selectWeightedKey(
      BATTER_RUN_KEYS,
      weights,
      rng,
    );

    return {
      type: "NO_BALL",
      batterRuns: BATTER_RUNS_BY_OUTCOME[batterRunsOutcome],
    };
  }

  return {
    type: "RUNS",
    batterRuns: BATTER_RUNS_BY_OUTCOME[outcome],
  };
}
