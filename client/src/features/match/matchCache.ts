import { count, isMatch, isScore, record } from "../../services/validation";
import type { Team } from "../../services/contracts";
import type { CachedScore, MatchState } from "./matchSlice";

const key = (id: string) => `krikbuzz:score:v1:${id}`;

export function loadScore(id: string): CachedScore | null {
  try {
    const json = localStorage.getItem(key(id));
    if (json === null) return null;
    const value: unknown = JSON.parse(json);
    if (record(value) && isMatch(value.match, id) && isScore(value.score) &&
        typeof value.matchRunId === "string" && value.matchRunId.length > 0 &&
        (value.innings === 1 || value.innings === 2) && count(value.lastProcessedSeq)) {
      return {
        cachedAt: count(value.cachedAt) && value.cachedAt <= Date.now() ? value.cachedAt : undefined,
        battingTeamId: typeof value.battingTeamId === "string" ? value.battingTeamId : undefined,
        chaseTarget: value.innings === 2 && count(value.chaseTarget) && value.chaseTarget > 0 ? value.chaseTarget : null,
        match: value.match, score: value.score, matchRunId: value.matchRunId,
        innings: value.innings, lastProcessedSeq: value.lastProcessedSeq,
      };
    }
  } catch {
    // Browsers can deny storage access or contain invalid JSON.
  }
  clearScore(id);
  return null;
}

export function clearScore(id: string) {
  try {
    localStorage.removeItem(key(id));
  } catch {
    // Storage is optional. A new connection always starts with a REST snapshot.
  }
}

const publicTeam = ({ id, name, abbreviation }: Team) => ({ id, name, abbreviation });

export function saveScore(state: MatchState) {
  const { match, matchRunId, innings, score, lastProcessedSeq } = state;
  if (!match || state.initialization !== "ready") return;
  if (!matchRunId || !innings || !score) return clearScore(match.id);
  const { totalRuns, wickets, legalBalls, overs, runRate } = score;
  const value: CachedScore = {
    cachedAt: Date.now(),
    battingTeamId: state.battingTeam?.id,
    chaseTarget: state.chaseTarget,
    match: {
      id: match.id, status: match.status, oversPerInnings: match.oversPerInnings,
      teamA: publicTeam(match.teamA), teamB: publicTeam(match.teamB),
    },
    matchRunId, innings, lastProcessedSeq,
    score: { totalRuns, wickets, legalBalls, overs, runRate },
  };
  try {
    localStorage.setItem(key(match.id), JSON.stringify(value));
  } catch {
    clearScore(match.id);
  }
}
