import { validateCricketState } from "../cricket/rules.js";
import type { CricketState } from "../cricket/types.js";

export interface PersistedInningsState {
  id: string;
  matchId: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  nextBatterIndex: number;
  status: string;
}

export interface PersistedOverState {
  inningsId: string;
  matchId: string;
  overNumber: number;
  totalRuns: number;
  legalBalls: number;
  startedAt: Date | null;
  status: string;
}

export interface PersistedBatter {
  id: string;
  battingOrder: number;
}

export interface PersistedCricketState {
  innings: PersistedInningsState;
  over: PersistedOverState;
  battingLineup: readonly PersistedBatter[];
  maxOvers: number;
}

export class StateMappingError extends Error {
  constructor(message: string) {
    super(`Persisted cricket state is invalid: ${message}`);
    this.name = "StateMappingError";
  }
}

export function mapPersistedStateToCricketState(
  persisted: PersistedCricketState,
): CricketState {
  const { innings, over, battingLineup, maxOvers } = persisted;

  if (innings.status !== "LIVE") {
    throw new StateMappingError("innings is not active");
  }
  if (innings.inningsNumber !== 1 && innings.inningsNumber !== 2) {
    throw new StateMappingError("innings number must be 1 or 2");
  }
  if (over.status !== "LIVE" && over.status !== "UPCOMING") {
    throw new StateMappingError("current over is not active");
  }
  if (over.inningsId !== innings.id || over.matchId !== innings.matchId) {
    throw new StateMappingError("over does not belong to the active innings");
  }
  if (battingLineup.length !== 11) {
    throw new StateMappingError("batting lineup must contain eleven players");
  }
  if (
    battingLineup.some(
      (player, index) =>
        !player.id || player.battingOrder !== index + 1,
    )
  ) {
    throw new StateMappingError("batting lineup must have ordered player IDs");
  }
  if (
    over.overNumber !== Math.floor(innings.legalBalls / 6) + 1 ||
    over.legalBalls !== innings.legalBalls % 6 ||
    over.totalRuns > innings.totalRuns
  ) {
    throw new StateMappingError("over totals do not match innings progress");
  }
  if (
    over.status === "UPCOMING" &&
    (over.startedAt !== null || over.legalBalls !== 0 || over.totalRuns !== 0)
  ) {
    throw new StateMappingError("upcoming over already contains delivery state");
  }
  if (over.status === "LIVE" && over.startedAt === null) {
    throw new StateMappingError("live over has no start time");
  }
  if (innings.bowlerId === null) {
    throw new StateMappingError("active innings has no selected bowler");
  }

  const state: CricketState = {
    inningsNumber: innings.inningsNumber,
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    currentOverRuns: over.totalRuns,
    currentOverLegalBalls: over.legalBalls,
    strikerId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId: innings.bowlerId,
    battingLineup: battingLineup.map((player) => player.id),
    nextBatterIndex: innings.nextBatterIndex,
    maxOvers,
    ...(innings.target === null ? {} : { target: innings.target }),
  };

  try {
    validateCricketState(state);
  } catch (error) {
    if (error instanceof Error) {
      throw new StateMappingError(error.message);
    }

    throw error;
  }

  return state;
}
