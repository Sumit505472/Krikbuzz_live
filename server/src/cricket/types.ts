export type BatterRuns = 0 | 1 | 2 | 3 | 4 | 6;

/**
 * Simplified outcomes only: run-outs, byes, leg-byes, free hits, and
 * combinations such as a wicket on a wide/no-ball are unsupported.
 */
export type DeliveryOutcome =
  | { type: "RUNS"; batterRuns: BatterRuns }
  | { type: "WIDE" }
  | { type: "NO_BALL"; batterRuns?: BatterRuns }
  | { type: "WICKET" };

export interface CricketState {
  inningsNumber: 1 | 2;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  currentOverRuns: number;
  currentOverLegalBalls: number;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string;
  battingLineup: readonly string[];
  /** Zero-based index of the next batter who has not yet come to the crease. */
  nextBatterIndex: number;
  maxOvers: number;
  target?: number;
}

export interface InningsResult {
  inningsNumber: 1 | 2;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  /** First-innings chase target, or the target chased in the second innings. */
  target: number;
}

export type MatchResult =
  | { type: "WIN_BY_RUNS"; runs: number }
  | { type: "WIN_BY_WICKETS"; wicketsRemaining: number }
  | { type: "TIE" };

export interface DeliveryResult {
  state: CricketState;
  batterRuns: number;
  extraRuns: number;
  deliveryRuns: number;
  isLegal: boolean;
  isOverCompleted: boolean;
  isInningsCompleted: boolean;
  isMatchCompleted: boolean;
  wicketFell: boolean;
  dismissedPlayerId?: string;
  completedOverRuns?: number;
  inningsResult?: InningsResult;
  matchResult?: MatchResult;
}
