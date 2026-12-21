import { describe, expect, it, vi } from "vitest";
import { selectNextBowler } from "../../src/cricket/bowler.js";
import {
  DEFAULT_DELIVERY_WEIGHTS,
  generateDelivery,
  type DeliveryWeightOverrides,
  type RandomSource,
} from "../../src/cricket/generator.js";
import { isInningsCompleted } from "../../src/cricket/rules.js";
import { applyDelivery } from "../../src/cricket/scoring.js";
import type { CricketState } from "../../src/cricket/types.js";
import type { BowlingPlayer } from "../../src/cricket/bowler.js";

function sequenceRng(values: readonly number[]): RandomSource {
  let index = 0;
  return () => values[index++] ?? 0;
}

function seededRng(seed: number): RandomSource {
  let state = seed >>> 0;

  return () => {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const stateForDelivery = (): CricketState => ({
  inningsNumber: 1,
  totalRuns: 0,
  wickets: 0,
  legalBalls: 0,
  currentOverRuns: 0,
  currentOverLegalBalls: 0,
  strikerId: "batter-1",
  nonStrikerId: "batter-2",
  bowlerId: "bowler-1",
  battingLineup: Array.from({ length: 11 }, (_, index) => `batter-${index + 1}`),
  nextBatterIndex: 2,
  maxOvers: 20,
});

describe("generateDelivery", () => {
  it.each([
    { rngValue: 0, expected: { type: "RUNS", batterRuns: 0 } },
    { rngValue: 0.3, expected: { type: "RUNS", batterRuns: 1 } },
    { rngValue: 0.62, expected: { type: "RUNS", batterRuns: 2 } },
    { rngValue: 0.72, expected: { type: "RUNS", batterRuns: 3 } },
    { rngValue: 0.74, expected: { type: "RUNS", batterRuns: 4 } },
    { rngValue: 0.85, expected: { type: "RUNS", batterRuns: 6 } },
    { rngValue: 0.91, expected: { type: "WICKET" } },
    { rngValue: 0.96, expected: { type: "WIDE" } },
    { rngValue: 0.99, expected: { type: "NO_BALL", batterRuns: 0 } },
  ] as const)(
    "selects the expected outcome at cumulative boundary $rngValue",
    ({ rngValue, expected }) => {
      expect(generateDelivery({ rng: sequenceRng([rngValue, 0]) })).toEqual(
        expected,
      );
    },
  );

  it("uses Math.random by default", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);

    try {
      expect(generateDelivery()).toEqual({ type: "RUNS", batterRuns: 0 });
      expect(random).toHaveBeenCalledOnce();
    } finally {
      random.mockRestore();
    }
  });

  it("handles zero and values just below one", () => {
    expect(generateDelivery({ rng: sequenceRng([0]) })).toEqual({
      type: "RUNS",
      batterRuns: 0,
    });
    expect(
      generateDelivery({
        rng: sequenceRng([1 - Number.EPSILON, 1 - Number.EPSILON]),
      }),
    ).toEqual({ type: "NO_BALL", batterRuns: 6 });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0.01, 1, -1])(
    "rejects RNG value %s",
    (value) => {
      expect(() => generateDelivery({ rng: () => value })).toThrow(RangeError);
    },
  );

  it("supports custom weights whose total is not 100", () => {
    const weights: DeliveryWeightOverrides = {
      DOT: 2,
      SINGLE: 1,
      DOUBLE: 0,
      TRIPLE: 0,
      FOUR: 0,
      SIX: 0,
      WICKET: 0,
      WIDE: 0,
      NO_BALL: 0,
    };

    expect(generateDelivery({ weights, rng: () => 0.67 })).toEqual({
      type: "RUNS",
      batterRuns: 1,
    });
  });

  it("does not select zero-weight outcomes", () => {
    const weights: DeliveryWeightOverrides = {
      DOT: 0,
      SINGLE: 1,
      DOUBLE: 0,
      TRIPLE: 0,
      FOUR: 0,
      SIX: 0,
      WICKET: 0,
      WIDE: 0,
      NO_BALL: 0,
    };

    expect(generateDelivery({ weights, rng: () => 0 })).toEqual({
      type: "RUNS",
      batterRuns: 1,
    });
  });

  it("rejects negative, non-finite, and all-zero weights", () => {
    expect(() =>
      generateDelivery({
        weights: { ...DEFAULT_DELIVERY_WEIGHTS, DOT: -1 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      generateDelivery({
        weights: { ...DEFAULT_DELIVERY_WEIGHTS, SIX: Number.NaN },
      }),
    ).toThrow(RangeError);
    expect(() =>
      generateDelivery({
        weights: Object.fromEntries(
          Object.keys(DEFAULT_DELIVERY_WEIGHTS).map((key) => [key, 0]),
        ) as DeliveryWeightOverrides,
      }),
    ).toThrow(RangeError);
  });

  it("does not mutate default or custom weight configuration", () => {
    const weights = Object.freeze({ ...DEFAULT_DELIVERY_WEIGHTS });
    const before = { ...weights };

    generateDelivery({ weights, rng: () => 0.5 });

    expect(weights).toEqual(before);
    expect(DEFAULT_DELIVERY_WEIGHTS).toEqual(before);
  });

  it("generates outcomes accepted by the deterministic scoring engine", () => {
    const rng = sequenceRng([
      0,
      0.3,
      0.62,
      0.72,
      0.74,
      0.85,
      0.91,
      0.96,
      0.99,
      0,
    ]);

    for (let deliveryNumber = 0; deliveryNumber < 9; deliveryNumber += 1) {
      const delivery = generateDelivery({ rng });
      expect(() => applyDelivery(stateForDelivery(), delivery)).not.toThrow();
    }
  });

  it("returns identical results for identical injected RNG sequences", () => {
    const values = [0.1, 0.5, 0.91, 0.97, 0.99, 0.4, 0.3, 0.8];
    const firstRng = sequenceRng(values);
    const first = Array.from({ length: 8 }, () =>
      generateDelivery({ rng: firstRng }),
    );
    const secondRng = sequenceRng(values);
    const second = Array.from({ length: 8 }, () =>
      generateDelivery({ rng: secondRng }),
    );

    expect(first).toEqual(second);
  });
});

describe("in-memory deterministic innings simulation", () => {
  it("combines generation, scoring, and quota-aware bowler selection", () => {
    const rng = seededRng(20_251_221);
    const bowlers: BowlingPlayer[] = Array.from({ length: 7 }, (_, index) => ({
      id: `bowler-${index + 1}`,
      canBowl: true,
    }));
    const completedOversPerBowler = new Map<string, number>();
    let bowlerIdsPerOver: string[] = [];
    let state: CricketState = {
      ...stateForDelivery(),
      bowlerId: selectNextBowler({
        eligiblePlayers: bowlers,
        previousBowlerId: null,
        completedOversPerBowler,
        maxInningsOvers: 20,
        rng,
      }).id,
    };
    let activeBowlerId = state.bowlerId;
    let deliveryCount = 0;
    const maxGeneratedDeliveries = 1_000;

    while (!isInningsCompleted(state) && deliveryCount < maxGeneratedDeliveries) {
      const previousState = state;
      const result = applyDelivery(
        previousState,
        generateDelivery({ rng }),
      );
      deliveryCount += 1;

      expect(previousState.bowlerId).toBe(activeBowlerId);
      expect(result.state.bowlerId).toBe(activeBowlerId);
      expect(result.state.totalRuns).toBeGreaterThanOrEqual(previousState.totalRuns);
      expect(result.state.wickets).toBeLessThanOrEqual(10);
      expect(result.state.legalBalls).toBeLessThanOrEqual(120);

      state = result.state;

      if (result.isOverCompleted) {
        expect(state.legalBalls % 6).toBe(0);
        bowlerIdsPerOver.push(activeBowlerId);
        completedOversPerBowler.set(
          activeBowlerId,
          (completedOversPerBowler.get(activeBowlerId) ?? 0) + 1,
        );

        if (!result.isInningsCompleted) {
          activeBowlerId = selectNextBowler({
            eligiblePlayers: bowlers,
            previousBowlerId: activeBowlerId,
            completedOversPerBowler,
            maxInningsOvers: 20,
            rng,
          }).id;
          state = { ...state, bowlerId: activeBowlerId };
        }
      }
    }

    expect(deliveryCount).toBeLessThan(maxGeneratedDeliveries);
    expect(isInningsCompleted(state)).toBe(true);
    expect(state.wickets).toBeLessThanOrEqual(10);
    expect(state.legalBalls).toBeLessThanOrEqual(120);
    expect(bowlerIdsPerOver.length).toBe(Math.floor(state.legalBalls / 6));
    expect(
      bowlerIdsPerOver.every(
        (bowlerId, index) =>
          index === 0 || bowlerId !== bowlerIdsPerOver[index - 1],
      ),
    ).toBe(true);
    expect(
      [...completedOversPerBowler.values()].every((overs) => overs <= 4),
    ).toBe(true);
  });
});
