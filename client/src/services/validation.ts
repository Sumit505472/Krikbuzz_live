import type { Ball, MatchInfo, MatchSnapshot, Player, Score } from "./contracts";
import type { LeaderboardUpdate } from "./leaderboardApi";

export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const positive = (n: unknown): n is number => count(n) && n > 0;
const rate = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const text = (value: unknown) => typeof value === "string" && value.length > 0;

export function isLeaderboardUpdate(value: unknown, id: string): value is LeaderboardUpdate {
  return record(value) && value.type === "leaderboard_update" && value.matchId === id &&
    text(value.matchRunId) && positive(value.throughSeq) && Array.isArray(value.leaderboard) &&
    value.leaderboard.length <= 20 && value.leaderboard.every((entry) =>
      record(entry) && positive(entry.rank) && entry.rank <= 20 && text(entry.name) && text(entry.userId) &&
      count(entry.totalPoints) && count(entry.correctPredictions) && count(entry.adjacentPredictions) &&
      positive(entry.totalPredictions) && rate(entry.accuracy) && entry.accuracy <= 100);
}
const player = (value: unknown): value is Player => record(value) && text(value.id) && text(value.name);
const team = (value: unknown) => record(value) && player(value) && text(value.abbreviation);
const squadPlayer = (value: unknown) =>
  value === null || (record(value) && player(value) && positive(value.battingOrder));

export function isScore(value: unknown): value is Score {
  return record(value) && count(value.totalRuns) && count(value.wickets) && value.wickets <= 10 &&
    count(value.legalBalls) && typeof value.overs === "string" && /^\d+\.[0-5]$/.test(value.overs) &&
    rate(value.runRate);
}

export function isMatch(value: unknown, id: string): value is MatchInfo {
  return record(value) && value.id === id && positive(value.oversPerInnings) &&
    team(value.teamA) && team(value.teamB) && typeof value.status === "string" &&
    ["scheduled", "live", "completed", "abandoned"].includes(value.status);
}

export function isBall(value: unknown, id: string): value is Ball {
  return record(value) && value.type === "ball" && value.matchId === id && text(value.matchRunId) &&
    positive(value.seq) && (value.innings === 1 || value.innings === 2) && positive(value.over) &&
    positive(value.deliveryNumber) && isScore(value.score) && player(value.batter) &&
    player(value.nonStriker) && player(value.bowler) && count(value.batterRuns) &&
    count(value.extraRuns) && count(value.totalRuns) &&
    (value.extraType === null || (typeof value.extraType === "string" &&
      ["WIDE", "NO_BALL", "BYE", "LEG_BYE", "PENALTY"].includes(value.extraType))) &&
    typeof value.isLegal === "boolean" && typeof value.isWicket === "boolean" &&
    (value.dismissedPlayer === null || player(value.dismissedPlayer)) &&
    (value.commentary === null || typeof value.commentary === "string") &&
    typeof value.timestamp === "string" && Number.isFinite(Date.parse(value.timestamp));
}

export function isCommentaryUpdate(
  value: unknown,
  id: string,
): value is { type: "commentary_update"; matchId: string; matchRunId: string; seq: number; commentary: string; source: "AI" | "DETERMINISTIC" } {
  return record(value) && value.type === "commentary_update" && value.matchId === id &&
    text(value.matchRunId) && positive(value.seq) && text(value.commentary) &&
    (value.source === "AI" || value.source === "DETERMINISTIC");
}

export function isSummaryUpdate(
  value: unknown,
  id: string,
): value is { type: "summary_update"; matchId: string; summaryId: string; summaryType: "INNINGS_1" | "INNINGS_2" | "MATCH"; source: "AI" | "DETERMINISTIC"; status: "COMPLETED" | "FAILED" } {
  return record(value) && value.type === "summary_update" && value.matchId === id &&
    text(value.summaryId) && ["INNINGS_1", "INNINGS_2", "MATCH"].includes(String(value.summaryType)) &&
    (value.source === "AI" || value.source === "DETERMINISTIC") &&
    (value.status === "COMPLETED" || value.status === "FAILED");
}

export function isSnapshot(value: unknown, id: string): value is MatchSnapshot {
  if (!record(value) || !isMatch(value.match, id) || !count(value.currentSeq)) return false;
  const seq = value.currentSeq;
  const innings = value.currentInnings;
  const over = record(innings) ? innings.currentOver : null;
  return (value.currentMatchRunId === null || text(value.currentMatchRunId)) &&
    Array.isArray(value.last12Deliveries) && value.last12Deliveries.length <= 12 &&
    value.last12Deliveries.every((ball) => isBall(ball, id) && ball.seq <= seq) &&
    (innings === null || (record(innings) && isScore(innings) && text(value.currentMatchRunId) &&
      (innings.inningsNumber === 1 || innings.inningsNumber === 2) &&
      team(innings.battingTeam) && team(innings.bowlingTeam) &&
      squadPlayer(innings.striker) && squadPlayer(innings.nonStriker) && squadPlayer(innings.bowler) &&
      (innings.target === null || count(innings.target)) &&
      (innings.remainingRuns === null || count(innings.remainingRuns)) &&
      (innings.requiredRunRate === null || rate(innings.requiredRunRate)) &&
      count(innings.remainingLegalDeliveries) && (over === null ||
        (record(over) && positive(over.overNumber) && count(over.totalRuns) && count(over.legalBalls) &&
          count(over.deliveryCount) && typeof over.status === "string" &&
          ["upcoming", "live", "completed"].includes(over.status)))));
}
