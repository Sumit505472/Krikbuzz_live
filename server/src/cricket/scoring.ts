import {
  createInningsResult,
  determineMatchResult,
  isInningsCompleted,
  validateCricketState,
  validateDeliveryOutcome,
} from "./rules.js";
import type {
  CricketState,
  DeliveryOutcome,
  DeliveryResult,
} from "./types.js";

export function applyDelivery(
  state: CricketState,
  delivery: DeliveryOutcome,
): DeliveryResult {
  validateCricketState(state);

  if (isInningsCompleted(state)) {
    throw new Error("Cannot apply a delivery after the innings is complete");
  }

  validateDeliveryOutcome(delivery);

  let batterRuns = 0;
  let extraRuns = 0;
  let isLegal = true;
  let wicketFell = false;

  switch (delivery.type) {
    case "RUNS":
      batterRuns = delivery.batterRuns;
      break;
    case "WIDE":
      extraRuns = 1;
      isLegal = false;
      break;
    case "NO_BALL":
      batterRuns = delivery.batterRuns ?? 0;
      extraRuns = 1;
      isLegal = false;
      break;
    case "WICKET":
      wicketFell = true;
      break;
  }

  const deliveryRuns = batterRuns + extraRuns;
  const totalRuns = state.totalRuns + deliveryRuns;
  const wickets = state.wickets + Number(wicketFell);
  const legalBalls = state.legalBalls + Number(isLegal);
  const overLegalBalls = state.currentOverLegalBalls + Number(isLegal);
  const overRuns = state.currentOverRuns + deliveryRuns;

  if (!Number.isSafeInteger(totalRuns) || !Number.isSafeInteger(overRuns)) {
    throw new RangeError("Delivery score exceeds the safe integer range");
  }

  const isOverCompleted = overLegalBalls === 6;
  const currentOverRuns = isOverCompleted ? 0 : overRuns;
  const currentOverLegalBalls = isOverCompleted ? 0 : overLegalBalls;

  const scoredState: CricketState = {
    ...state,
    totalRuns,
    wickets,
    legalBalls,
    currentOverRuns,
    currentOverLegalBalls,
  };
  const inningsCompleted = isInningsCompleted(scoredState);
  const isMatchCompleted =
    inningsCompleted && scoredState.inningsNumber === 2;

  let strikerId = state.strikerId;
  let nonStrikerId = state.nonStrikerId;
  let nextBatterIndex = state.nextBatterIndex;
  let dismissedPlayerId: string | undefined;

  if (wicketFell) {
    dismissedPlayerId = state.strikerId ?? undefined;
    strikerId = null;

    if (!inningsCompleted) {
      const nextBatterId = state.battingLineup[nextBatterIndex];

      if (!nextBatterId) {
        throw new RangeError("No batter remains in the configured lineup");
      }

      strikerId = nextBatterId;
      nextBatterIndex += 1;
    }
  }

  const shouldSwapStrike =
    !inningsCompleted &&
    ((batterRuns % 2 === 1) !== isOverCompleted);

  if (shouldSwapStrike) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  const updatedState: CricketState = {
    ...scoredState,
    strikerId,
    nonStrikerId,
    nextBatterIndex,
  };

  const result: DeliveryResult = {
    state: updatedState,
    batterRuns,
    extraRuns,
    deliveryRuns,
    isLegal,
    isOverCompleted,
    isInningsCompleted: inningsCompleted,
    isMatchCompleted,
    wicketFell,
  };

  if (dismissedPlayerId !== undefined) {
    result.dismissedPlayerId = dismissedPlayerId;
  }

  if (isOverCompleted) {
    result.completedOverRuns = overRuns;
  }

  if (inningsCompleted) {
    result.inningsResult = createInningsResult(updatedState);
  }

  if (isMatchCompleted) {
    result.matchResult = determineMatchResult(updatedState);
  }

  return result;
}
