import type { Ball, Scorecard } from "../../services/contracts";
import type { MatchState } from "./matchSlice";

export type InningsCard = Scorecard["innings"][number];
export const formatName = (overs: number) => overs === 20 ? "T20" : `${overs} overs`;
export const inningsName = (n: number) => n === 1 ? "1st innings" : "2nd innings";
export const runsLabel = (n: number) => `${n} run${n === 1 ? "" : "s"}`;
export const wicketsLabel = (n: number) => `${n} wicket${n === 1 ? "" : "s"}`;

// The score and chase target come from the server. These are display quantities.
export function matchProgress(state: MatchState) {
  const { match, score, chaseTarget, battingTeam, bowlingTeam, innings } = state;
  const remaining = match && score ? Math.max(0, match.oversPerInnings * 6 - score.legalBalls) : null;
  const needed = chaseTarget !== null && score ? Math.max(0, chaseTarget - score.totalRuns) : null;
  let result: string | null = null;
  if (innings === 2 && score && needed !== null && battingTeam && bowlingTeam) {
    if (needed === 0) result = `${battingTeam.name} won by ${wicketsLabel(10 - score.wickets)}`;
    else if (remaining === 0 || score.wickets === 10) {
      result = needed === 1 ? "Match tied" : `${bowlingTeam.name} won by ${runsLabel(needed - 1)}`;
    }
  }
  return { remaining, needed, result };
}

export function deliveryText(ball: Ball) {
  if (ball.commentary?.trim()) return ball.commentary;
  if (ball.isWicket) return ball.dismissedPlayer ? `${ball.dismissedPlayer.name} is dismissed.` : "Wicket.";
  if (ball.extraType === "NO_BALL") {
    return ball.batterRuns ? `No-ball and ${runsLabel(ball.batterRuns)} off the bat.` : `No-ball, ${runsLabel(ball.extraRuns)} added.`;
  }
  if (ball.extraType === "WIDE") return `Wide, ${runsLabel(ball.extraRuns)} added.`;
  if (ball.extraType) return `${runsLabel(ball.extraRuns)} in extras.`;
  if (!ball.totalRuns) return "Dot ball. No run.";
  if (ball.batterRuns === 4) return `Four runs for ${ball.batter.name}.`;
  if (ball.batterRuns === 6) return `Six runs for ${ball.batter.name}.`;
  return `${ball.batter.name} scores ${runsLabel(ball.batterRuns)}.`;
}

export function overKey(ball: Ball) {
  return `${ball.matchRunId}:${ball.innings}:${ball.over}`;
}

export function overTotals(balls: Ball[]) {
  if (!balls.length || !balls.every((ball, index) =>
    ball.deliveryNumber === index + 1 && overKey(ball) === overKey(balls[0]) &&
    ball.seq === balls[0].seq + index)) return null;
  return balls.reduce((total, ball) => ({
    runs: total.runs + ball.totalRuns,
    wickets: total.wickets + Number(ball.isWicket),
    legal: total.legal + Number(ball.isLegal),
  }), { runs: 0, wickets: 0, legal: 0 });
}
