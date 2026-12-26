import {
  calculateRemainingBalls,
  calculateRequiredRunRate,
  determineMatchResult,
  isInningsCompleted,
} from "../cricket/rules.js";

export interface Probability {
  kind: "heuristic" | "win" | "tie";
  defending: number;
  chasing: number;
}

interface Chase {
  target: number | null;
  maxOvers: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  recentRuns: number;
  recentLegalBalls: number;
  phase: { name: string; fromOver: number; toOver: number };
}

// A simulator pace assumption, in runs per over. No training data or provider calls.
const BASE_RATE = 9.25;

export function estimateWinProbability(chase: Chase): Probability | null {
  const { target, totalRuns, legalBalls, maxOvers, wickets, recentRuns, recentLegalBalls } = chase;
  if (target === null || target <= 0 || maxOvers <= 0) return null;

  const score = { target, totalRuns, wickets, legalBalls, maxOvers };
  if (isInningsCompleted(score)) {
    const result = determineMatchResult({ ...score, inningsNumber: 2 });
    if (result.type === "TIE") return { kind: "tie", defending: 50, chasing: 50 };
    const chasing = result.type === "WIN_BY_WICKETS" ? 100 : 0;
    return { kind: "win", defending: 100 - chasing, chasing };
  }

  const left = calculateRemainingBalls(maxOvers, legalBalls);
  const required = calculateRequiredRunRate(target, totalRuns, left);
  if (required === null) return null;

  // Shrink both rates towards the same prior to damp early boundaries and extras.
  const current = (6 * totalRuns + 36 * BASE_RATE) / (legalBalls + 36);
  const recent = (6 * recentRuns + 18 * BASE_RATE) / (recentLegalBalls + 18);
  const expectedLosses = Math.min(6, maxOvers * 0.3) * legalBalls / (maxOvers * 6);
  const wicketsInHand = 10 - wickets;
  const resources = 0.45 * (wicketsInHand - (10 - expectedLosses));
  const { name, fromOver, toOver } = chase.phase;
  const progress = (legalBalls / 6 - fromOver + 1) / (toOver - fromOver + 1);
  const phase = name === "Death" ? -0.2 + 0.8 * progress :
    name === "Powerplay" ? 0.1 - 0.3 * progress : -0.2;
  const pace = 0.78 * BASE_RATE + 0.15 * current + 0.07 * recent + resources + phase;

  // Compare the projected margin to an uncertainty scale that grows with time left.
  const margin = (pace - required) * left / 6;
  const raw = 100 / (1 + Math.exp(-margin / (1.6 * Math.sqrt(left) + 0.5)));
  const chasing = Math.max(1, Math.min(99, Math.round(raw)));
  return { kind: "heuristic", defending: 100 - chasing, chasing };
}
