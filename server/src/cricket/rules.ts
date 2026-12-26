import type {
  CricketState,
  DeliveryOutcome,
  InningsResult,
  MatchResult,
} from "./types.js";

const LEGAL_BALLS_PER_OVER = 6;
const MAX_WICKETS = 10;

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
}

function isSupportedBatterRuns(value: unknown): value is 0 | 1 | 2 | 3 | 4 | 6 {
  return value === 0 || value === 1 || value === 2 || value === 3 ||
    value === 4 || value === 6;
}

function hasOnlyKeys(value: object, allowedKeys: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

export function validateDeliveryOutcome(delivery: DeliveryOutcome): void {
  if (typeof delivery !== "object" || delivery === null || !("type" in delivery)) {
    throw new TypeError("Invalid delivery outcome");
  }

  switch (delivery.type) {
    case "RUNS":
      if (
        !hasOnlyKeys(delivery, ["type", "batterRuns"]) ||
        !isSupportedBatterRuns(delivery.batterRuns)
      ) {
        throw new TypeError("Legal deliveries require supported batter runs only");
      }
      return;
    case "WIDE":
      if (!hasOnlyKeys(delivery, ["type"])) {
        throw new TypeError("A one-run wide cannot include other delivery outcomes");
      }
      return;
    case "NO_BALL":
      if (
        !hasOnlyKeys(delivery, ["type", "batterRuns"]) ||
        (delivery.batterRuns !== undefined &&
          !isSupportedBatterRuns(delivery.batterRuns))
      ) {
        throw new TypeError("No-balls require supported batter runs only");
      }
      return;
    case "WICKET":
      if (!hasOnlyKeys(delivery, ["type"])) {
        throw new TypeError("A standard wicket must be a legal zero-run delivery");
      }
      return;
    default:
      throw new TypeError("Unsupported delivery outcome");
  }
}

export function validateCricketState(state: CricketState): void {
  if (state.inningsNumber !== 1 && state.inningsNumber !== 2) {
    throw new RangeError("Innings number must be 1 or 2");
  }

  assertNonNegativeInteger(state.totalRuns, "Total runs");
  assertNonNegativeInteger(state.wickets, "Wickets");
  assertNonNegativeInteger(state.legalBalls, "Legal balls");
  assertNonNegativeInteger(state.currentOverRuns, "Current over runs");
  assertNonNegativeInteger(
    state.currentOverLegalBalls,
    "Current over legal balls",
  );

  if (
    !Number.isSafeInteger(state.maxOvers) ||
    state.maxOvers <= 0 ||
    !Number.isSafeInteger(state.maxOvers * LEGAL_BALLS_PER_OVER)
  ) {
    throw new RangeError("Maximum overs must be a positive safe integer");
  }

  if (state.wickets > MAX_WICKETS) {
    throw new RangeError("Wickets cannot exceed ten");
  }

  if (state.legalBalls > state.maxOvers * LEGAL_BALLS_PER_OVER) {
    throw new RangeError("Legal balls cannot exceed the innings limit");
  }

  if (
    state.currentOverLegalBalls > LEGAL_BALLS_PER_OVER - 1 ||
    state.currentOverLegalBalls !== state.legalBalls % LEGAL_BALLS_PER_OVER
  ) {
    throw new RangeError("Current over legal balls do not match innings state");
  }

  if (state.currentOverRuns > state.totalRuns) {
    throw new RangeError("Current over runs cannot exceed total innings runs");
  }

  if (
    !Array.isArray(state.battingLineup) ||
    state.battingLineup.length !== MAX_WICKETS + 1 ||
    state.battingLineup.some((playerId) => typeof playerId !== "string" || !playerId) ||
    new Set(state.battingLineup).size !== state.battingLineup.length
  ) {
    throw new TypeError("Batting lineup must contain eleven unique player IDs");
  }

  if (
    !Number.isSafeInteger(state.nextBatterIndex) ||
    state.nextBatterIndex < 2 ||
    state.nextBatterIndex > MAX_WICKETS + 1
  ) {
    throw new RangeError("Next batter index is outside the batting lineup");
  }

  if (typeof state.bowlerId !== "string" || state.bowlerId.length === 0) {
    throw new TypeError("Current bowler ID is required");
  }

  if (state.inningsNumber === 1 && state.target !== undefined) {
    throw new RangeError("The first innings cannot have a chase target");
  }

  if (state.inningsNumber === 2) {
    if (
      state.target === undefined ||
      !Number.isSafeInteger(state.target) ||
      state.target <= 0
    ) {
      throw new RangeError("The second innings requires a positive chase target");
    }
  }

  if (!isInningsCompleted(state)) {
    if (
      state.nextBatterIndex !== Math.min(state.wickets + 2, MAX_WICKETS + 1)
    ) {
      throw new RangeError("Next batter index is inconsistent with wickets");
    }

    if (
      typeof state.strikerId !== "string" ||
      typeof state.nonStrikerId !== "string" ||
      state.strikerId === state.nonStrikerId ||
      !state.battingLineup.includes(state.strikerId) ||
      !state.battingLineup.includes(state.nonStrikerId)
    ) {
      throw new TypeError("An active innings requires two distinct batting players");
    }
  }
}

type InningsScore = Pick<CricketState, "totalRuns" | "wickets" | "legalBalls" | "maxOvers" | "target">;

export function isInningsCompleted(state: InningsScore): boolean {
  return (
    state.wickets >= MAX_WICKETS ||
    state.legalBalls >= state.maxOvers * LEGAL_BALLS_PER_OVER ||
    (state.target !== undefined && state.totalRuns >= state.target)
  );
}

export function formatOvers(legalBalls: number): string {
  assertNonNegativeInteger(legalBalls, "Legal balls");
  return `${Math.floor(legalBalls / LEGAL_BALLS_PER_OVER)}.${legalBalls % LEGAL_BALLS_PER_OVER}`;
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  assertNonNegativeInteger(totalRuns, "Total runs");
  assertNonNegativeInteger(legalBalls, "Legal balls");

  if (legalBalls === 0) {
    return 0;
  }

  return (totalRuns * LEGAL_BALLS_PER_OVER) / legalBalls;
}

/**
 * Returns null when the chase is incomplete but no deliveries remain.
 */
export function calculateRequiredRunRate(
  target: number,
  totalRuns: number,
  remainingBalls: number,
): number | null {
  if (!Number.isSafeInteger(target) || target <= 0) {
    throw new RangeError("Target must be a positive safe integer");
  }
  assertNonNegativeInteger(totalRuns, "Total runs");
  assertNonNegativeInteger(remainingBalls, "Remaining balls");

  if (totalRuns >= target) {
    return 0;
  }

  if (remainingBalls === 0) {
    return null;
  }

  return ((target - totalRuns) * LEGAL_BALLS_PER_OVER) / remainingBalls;
}

export function calculateRemainingBalls(
  maxOvers: number,
  legalBalls: number,
): number {
  if (
    !Number.isSafeInteger(maxOvers) ||
    maxOvers <= 0 ||
    !Number.isSafeInteger(maxOvers * LEGAL_BALLS_PER_OVER)
  ) {
    throw new RangeError("Maximum overs must be a positive safe integer");
  }
  assertNonNegativeInteger(legalBalls, "Legal balls");

  return Math.max(0, maxOvers * LEGAL_BALLS_PER_OVER - legalBalls);
}

export function createInningsResult(state: CricketState): InningsResult {
  if (!isInningsCompleted(state)) {
    throw new TypeError("An innings result requires a completed innings");
  }

  const target =
    state.inningsNumber === 1 ? state.totalRuns + 1 : state.target;

  if (target === undefined) {
    throw new TypeError("The second innings requires a chase target");
  }

  return {
    inningsNumber: state.inningsNumber,
    totalRuns: state.totalRuns,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    target,
  };
}

export function determineMatchResult(state: InningsScore & Pick<CricketState, "inningsNumber">): MatchResult {
  if (
    state.inningsNumber !== 2 ||
    state.target === undefined ||
    !isInningsCompleted(state)
  ) {
    throw new TypeError("A match result requires a completed second innings");
  }

  if (state.totalRuns >= state.target) {
    return {
      type: "WIN_BY_WICKETS",
      wicketsRemaining: MAX_WICKETS - state.wickets,
    };
  }

  if (state.totalRuns === state.target - 1) {
    return { type: "TIE" };
  }

  return {
    type: "WIN_BY_RUNS",
    runs: state.target - 1 - state.totalRuns,
  };
}
