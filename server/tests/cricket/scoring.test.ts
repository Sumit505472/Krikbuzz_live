import { describe, expect, it } from "vitest";
import {
  calculateRemainingBalls,
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
} from "../../src/cricket/rules.js";
import { applyDelivery } from "../../src/cricket/scoring.js";
import type {
  CricketState,
  DeliveryOutcome,
} from "../../src/cricket/types.js";

const battingLineup = Array.from({ length: 11 }, (_, index) => `player-${index + 1}`);

function makeState(overrides: Partial<CricketState> = {}): CricketState {
  const state: CricketState = {
    inningsNumber: 1,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    currentOverRuns: 0,
    currentOverLegalBalls: 0,
    strikerId: battingLineup[0],
    nonStrikerId: battingLineup[1],
    bowlerId: "bowler-1",
    battingLineup,
    nextBatterIndex: 2,
    maxOvers: 20,
    ...overrides,
  };

  if (!("nextBatterIndex" in overrides)) {
    state.nextBatterIndex = Math.min(state.wickets + 2, battingLineup.length);
  }

  return state;
}

describe("formatOvers", () => {
  it.each([
    [0, "0.0"],
    [5, "0.5"],
    [6, "1.0"],
    [17, "2.5"],
    [63, "10.3"],
    [120, "20.0"],
  ])("formats %i legal balls as %s", (legalBalls, expected) => {
    expect(formatOvers(legalBalls)).toBe(expected);
  });
});

describe("run-rate utilities", () => {
  it("returns zero when no legal balls have been delivered", () => {
    expect(calculateRunRate(12, 0)).toBe(0);
  });

  it("calculates run rate using legal balls without display rounding", () => {
    expect(calculateRunRate(100, 63)).toBeCloseTo(9.5238095238);
  });

  it("calculates remaining balls and clamps an exhausted innings to zero", () => {
    expect(calculateRemainingBalls(20, 63)).toBe(57);
    expect(calculateRemainingBalls(20, 120)).toBe(0);
    expect(calculateRemainingBalls(20, 121)).toBe(0);
  });

  it("returns zero for a completed chase and null when no balls remain", () => {
    expect(calculateRequiredRunRate(101, 101, 12)).toBe(0);
    expect(calculateRequiredRunRate(101, 100, 0)).toBeNull();
    expect(calculateRequiredRunRate(101, 41, 60)).toBe(6);
  });
});

describe("legal batter-run deliveries", () => {
  it.each([
    { name: "dot ball", batterRuns: 0, expectedStriker: "player-1" },
    { name: "single", batterRuns: 1, expectedStriker: "player-2" },
    { name: "double", batterRuns: 2, expectedStriker: "player-1" },
    { name: "triple", batterRuns: 3, expectedStriker: "player-2" },
    { name: "four", batterRuns: 4, expectedStriker: "player-1" },
    { name: "six", batterRuns: 6, expectedStriker: "player-1" },
  ] as const)("$name scores correctly", ({ batterRuns, expectedStriker }) => {
    const result = applyDelivery(makeState(), {
      type: "RUNS",
      batterRuns,
    });

    expect(result.batterRuns).toBe(batterRuns);
    expect(result.extraRuns).toBe(0);
    expect(result.deliveryRuns).toBe(batterRuns);
    expect(result.state.totalRuns).toBe(batterRuns);
    expect(result.state.legalBalls).toBe(1);
    expect(result.state.strikerId).toBe(expectedStriker);
  });

  it("does not mutate the input state", () => {
    const state = Object.freeze({
      ...makeState(),
      battingLineup: Object.freeze([...battingLineup]),
    });
    const before = {
      ...state,
      battingLineup: [...state.battingLineup],
    };

    applyDelivery(state, { type: "RUNS", batterRuns: 4 });

    expect(state).toEqual(before);
  });
});

describe("illegal deliveries", () => {
  it("adds a one-run wide without rotating strike or counting a legal ball", () => {
    const result = applyDelivery(makeState(), { type: "WIDE" });

    expect(result.extraRuns).toBe(1);
    expect(result.deliveryRuns).toBe(1);
    expect(result.isLegal).toBe(false);
    expect(result.state.totalRuns).toBe(1);
    expect(result.state.legalBalls).toBe(0);
    expect(result.state.strikerId).toBe("player-1");
    expect(result.state.currentOverRuns).toBe(1);
  });

  it("adds the no-ball penalty and rotates only for odd batter runs", () => {
    const penaltyOnly = applyDelivery(makeState(), { type: "NO_BALL" });
    const batterSingle = applyDelivery(makeState(), {
      type: "NO_BALL",
      batterRuns: 1,
    });

    expect(penaltyOnly.deliveryRuns).toBe(1);
    expect(penaltyOnly.state.strikerId).toBe("player-1");
    expect(penaltyOnly.state.legalBalls).toBe(0);
    expect(batterSingle.deliveryRuns).toBe(2);
    expect(batterSingle.extraRuns).toBe(1);
    expect(batterSingle.state.strikerId).toBe("player-2");
  });

  it("keeps five legal balls and a wide at 0.5 overs", () => {
    let state = makeState();

    for (let ball = 0; ball < 5; ball += 1) {
      state = applyDelivery(state, { type: "RUNS", batterRuns: 0 }).state;
    }

    const wide = applyDelivery(state, { type: "WIDE" });

    expect(wide.state.legalBalls).toBe(5);
    expect(wide.state.currentOverLegalBalls).toBe(5);
    expect(formatOvers(wide.state.legalBalls)).toBe("0.5");
  });

  it("allows multiple wides and no-balls before six legal balls complete an over", () => {
    let state = makeState();
    state = applyDelivery(state, { type: "WIDE" }).state;
    state = applyDelivery(state, { type: "NO_BALL" }).state;
    state = applyDelivery(state, { type: "WIDE" }).state;

    let result;
    for (let ball = 0; ball < 6; ball += 1) {
      result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });
      state = result.state;
    }

    expect(state.legalBalls).toBe(6);
    expect(result?.isOverCompleted).toBe(true);
    expect(result?.completedOverRuns).toBe(3);
    expect(state.totalRuns).toBe(3);
  });
});

describe("over transitions and strike rotation", () => {
  it("completes an over after exactly six legal deliveries", () => {
    let state = makeState();
    let result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });

    for (let ball = 1; ball < 6; ball += 1) {
      state = result.state;
      result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });
    }

    expect(result.isOverCompleted).toBe(true);
    expect(result.completedOverRuns).toBe(0);
    expect(result.state.legalBalls).toBe(6);
    expect(result.state.currentOverLegalBalls).toBe(0);
    expect(result.state.currentOverRuns).toBe(0);
    expect(result.state.strikerId).toBe("player-2");
  });

  it("rotates twice for a single on the sixth legal delivery", () => {
    const state = makeState({
      legalBalls: 5,
      currentOverLegalBalls: 5,
    });

    const result = applyDelivery(state, {
      type: "RUNS",
      batterRuns: 1,
    });

    expect(result.isOverCompleted).toBe(true);
    expect(result.state.strikerId).toBe("player-1");
    expect(result.state.nonStrikerId).toBe("player-2");
  });

  it("replaces a dismissed striker before switching ends at over completion", () => {
    const state = makeState({
      legalBalls: 5,
      currentOverLegalBalls: 5,
    });

    const result = applyDelivery(state, { type: "WICKET" });

    expect(result.wicketFell).toBe(true);
    expect(result.dismissedPlayerId).toBe("player-1");
    expect(result.isOverCompleted).toBe(true);
    expect(result.state.strikerId).toBe("player-2");
    expect(result.state.nonStrikerId).toBe("player-3");
    expect(result.state.nextBatterIndex).toBe(3);
  });

  it("introduces the next batter after a wicket when the innings continues", () => {
    const result = applyDelivery(makeState(), { type: "WICKET" });

    expect(result.state.wickets).toBe(1);
    expect(result.state.strikerId).toBe("player-3");
    expect(result.state.nonStrikerId).toBe("player-2");
    expect(result.state.nextBatterIndex).toBe(3);
  });

  it("does not introduce a batter when a wicket ends the innings", () => {
    const state = makeState({
      legalBalls: 5,
      currentOverLegalBalls: 5,
      maxOvers: 1,
    });

    const result = applyDelivery(state, { type: "WICKET" });

    expect(result.isInningsCompleted).toBe(true);
    expect(result.state.strikerId).toBeNull();
    expect(result.state.nextBatterIndex).toBe(2);
  });

  it("includes extras in completed-over runs before resetting over counters", () => {
    let state = makeState({
      totalRuns: 5,
      currentOverRuns: 5,
      legalBalls: 5,
      currentOverLegalBalls: 5,
    });
    state = applyDelivery(state, { type: "WIDE" }).state;

    const result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });

    expect(result.completedOverRuns).toBe(6);
    expect(result.state.currentOverRuns).toBe(0);
    expect(result.state.currentOverLegalBalls).toBe(0);
  });
});

describe("innings and match completion", () => {
  it("ends at ten wickets without introducing an eleventh batter", () => {
    const state = makeState({
      wickets: 9,
      nextBatterIndex: 11,
      strikerId: "player-10",
      nonStrikerId: "player-11",
    });

    const result = applyDelivery(state, { type: "WICKET" });

    expect(result.isInningsCompleted).toBe(true);
    expect(result.isMatchCompleted).toBe(false);
    expect(result.state.wickets).toBe(10);
    expect(result.state.strikerId).toBeNull();
    expect(result.state.nextBatterIndex).toBe(11);
    expect(result.inningsResult?.target).toBe(1);
  });

  it("completes a 120-ball T20 innings and does not create the next innings", () => {
    let state = makeState();
    let result;

    for (let ball = 0; ball < 120; ball += 1) {
      result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });
      state = result.state;
    }

    expect(result?.isOverCompleted).toBe(true);
    expect(result?.isInningsCompleted).toBe(true);
    expect(result?.isMatchCompleted).toBe(false);
    expect(result?.inningsResult).toMatchObject({
      inningsNumber: 1,
      totalRuns: 0,
      legalBalls: 120,
      target: 1,
    });
    expect(state.inningsNumber).toBe(1);
  });

  it("supports a custom shorter innings", () => {
    let state = makeState({ maxOvers: 1 });
    let result;

    for (let ball = 0; ball < 6; ball += 1) {
      result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });
      state = result.state;
    }

    expect(result?.isInningsCompleted).toBe(true);
    expect(result?.inningsResult?.legalBalls).toBe(6);
  });

  it("provides the correct chase target after the first innings", () => {
    const state = makeState({
      totalRuns: 23,
      currentOverRuns: 23,
      legalBalls: 5,
      currentOverLegalBalls: 5,
      maxOvers: 1,
    });

    const result = applyDelivery(state, { type: "RUNS", batterRuns: 0 });

    expect(result.inningsResult?.target).toBe(24);
  });

  it("completes a chase by boundary, wide, or no-ball", () => {
    const byBoundary = applyDelivery(
      makeState({
        inningsNumber: 2,
        target: 10,
        totalRuns: 4,
        wickets: 2,
        nextBatterIndex: 4,
      }),
      { type: "RUNS", batterRuns: 6 },
    );
    const byWide = applyDelivery(
      makeState({
        inningsNumber: 2,
        target: 5,
        totalRuns: 4,
      }),
      { type: "WIDE" },
    );
    const byNoBall = applyDelivery(
      makeState({
        inningsNumber: 2,
        target: 5,
        totalRuns: 4,
      }),
      { type: "NO_BALL" },
    );

    for (const result of [byBoundary, byWide, byNoBall]) {
      expect(result.isInningsCompleted).toBe(true);
      expect(result.isMatchCompleted).toBe(true);
      expect(result.matchResult?.type).toBe("WIN_BY_WICKETS");
    }
    expect(byBoundary.matchResult).toEqual({
      type: "WIN_BY_WICKETS",
      wicketsRemaining: 8,
    });
    expect(byWide.state.legalBalls).toBe(0);
    expect(byNoBall.state.legalBalls).toBe(0);
  });

  it("determines a chase loss by runs and a tied match", () => {
    const losingState = makeState({
      inningsNumber: 2,
      target: 10,
      totalRuns: 8,
      legalBalls: 5,
      currentOverLegalBalls: 5,
      maxOvers: 1,
    });
    const tiedState = makeState({
      inningsNumber: 2,
      target: 11,
      totalRuns: 10,
      legalBalls: 5,
      currentOverLegalBalls: 5,
      maxOvers: 1,
    });

    const loss = applyDelivery(losingState, { type: "RUNS", batterRuns: 0 });
    const tie = applyDelivery(tiedState, { type: "RUNS", batterRuns: 0 });

    expect(loss.matchResult).toEqual({ type: "WIN_BY_RUNS", runs: 1 });
    expect(tie.matchResult).toEqual({ type: "TIE" });
  });

  it("rejects deliveries after innings completion", () => {
    const completedByOvers = makeState({
      maxOvers: 1,
      legalBalls: 6,
      currentOverLegalBalls: 0,
    });

    expect(() =>
      applyDelivery(completedByOvers, { type: "RUNS", batterRuns: 0 }),
    ).toThrow("Cannot apply a delivery after the innings is complete");
  });
});

describe("delivery validation", () => {
  it("rejects combinations that do not match a supported outcome", () => {
    const invalidDeliveries = [
      { type: "WIDE", batterRuns: 4 },
      { type: "RUNS", batterRuns: 5 },
      { type: "WICKET", batterRuns: 1 },
    ];

    for (const invalidDelivery of invalidDeliveries) {
      expect(() =>
        applyDelivery(makeState(), invalidDelivery as DeliveryOutcome),
      ).toThrow(TypeError);
    }
  });
});
