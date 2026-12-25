import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Ball, MatchInfo, MatchSnapshot, Player, Score, Team } from "../../services/contracts";

export interface CachedScore {
  cachedAt?: number;
  battingTeamId?: string;
  chaseTarget?: number | null;
  match: MatchInfo;
  matchRunId: string;
  innings: number;
  score: Score;
  lastProcessedSeq: number;
}

export interface MatchState {
  cachedAt?: number;
  match: MatchInfo | null;
  matchRunId: string | null;
  innings: number | null;
  score: Score | null;
  battingTeam: Team | null;
  bowlingTeam: Team | null;
  chaseTarget: number | null;
  requiredRunRate: number | null;
  striker: Player | null;
  nonStriker: Player | null;
  currentBowler: Player | null;
  recentDeliveries: Ball[];
  lastProcessedSeq: number;
  initialization: "idle" | "cached" | "ready";
}

const initialState: MatchState = {
  match: null, matchRunId: null, innings: null, score: null,
  battingTeam: null, bowlingTeam: null, chaseTarget: null, requiredRunRate: null,
  striker: null, nonStriker: null, currentBowler: null, recentDeliveries: [],
  lastProcessedSeq: 0, initialization: "idle",
};

function fromSnapshot(snapshot: MatchSnapshot): MatchState {
  const innings = snapshot.currentInnings;
  return {
    match: snapshot.match,
    matchRunId: snapshot.currentMatchRunId,
    innings: innings?.inningsNumber ?? null,
    score: innings ? {
      totalRuns: innings.totalRuns,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
      overs: innings.overs,
      runRate: innings.runRate,
    } : null,
    battingTeam: innings?.battingTeam ?? null,
    bowlingTeam: innings?.bowlingTeam ?? null,
    chaseTarget: innings?.target ?? null,
    requiredRunRate: innings?.requiredRunRate ?? null,
    striker: innings?.striker ?? null,
    nonStriker: innings?.nonStriker ?? null,
    currentBowler: innings?.bowler ?? null,
    recentDeliveries: snapshot.last12Deliveries.filter((ball) => ball.matchRunId === snapshot.currentMatchRunId),
    lastProcessedSeq: snapshot.currentSeq,
    initialization: "ready",
  };
}

// Events name the players on this ball. Only a snapshot supplies changed players
// for the next ball, the new innings, and the required rate during a chase.
export const playersMayChange = (ball: Ball) =>
  ball.isWicket || ball.batterRuns % 2 === 1 || (ball.isLegal && ball.score.legalBalls % 6 === 0);

const matchSlice = createSlice({
  name: "match",
  initialState,
  reducers: {
    resetMatch: () => initialState,
    showCachedScore(state, { payload }: PayloadAction<CachedScore>) {
      if (state.initialization !== "idle") return;
      const { battingTeamId, ...saved } = payload;
      const teams = [saved.match.teamA, saved.match.teamB];
      const battingTeam = teams.find((team) => team.id === battingTeamId) ?? null;
      const bowlingTeam = battingTeam ? teams.find((team) => team.id !== battingTeamId) ?? null : null;
      return { ...initialState, ...saved, battingTeam, bowlingTeam, initialization: "cached" };
    },
    initializeMatch(state, { payload }: PayloadAction<MatchSnapshot>) {
      if (state.match && state.match.id !== payload.match.id) return;
      if (state.initialization === "ready" && payload.currentSeq < state.lastProcessedSeq) return;
      return fromSnapshot(payload);
    },
    rebaseMatch(state, { payload }: PayloadAction<MatchSnapshot>) {
      // Only the server's 1008 cursor rejection permits rewinding a ready match.
      if (state.match?.id === payload.match.id) return fromSnapshot(payload);
    },
    refreshDetails(state, { payload }: PayloadAction<MatchSnapshot>) {
      if (state.match?.id !== payload.match.id || payload.currentSeq !== state.lastProcessedSeq) return;
      const next = fromSnapshot(payload);
      if (state.matchRunId === next.matchRunId) next.recentDeliveries = state.recentDeliveries;
      return next;
    },
    receiveBall(state, { payload: ball }: PayloadAction<Ball>) {
      if (state.initialization !== "ready" || ball.type !== "ball" ||
          state.match?.id !== ball.matchId || ball.seq !== state.lastProcessedSeq + 1) return;

      const newRun = state.matchRunId !== ball.matchRunId;
      if (newRun) state.recentDeliveries = [];
      if (newRun || state.innings !== ball.innings) {
        state.battingTeam = state.bowlingTeam = null;
        state.chaseTarget = null;
      }
      state.matchRunId = ball.matchRunId;
      state.innings = ball.innings;
      state.score = ball.score;
      state.requiredRunRate = null;
      const unknown = playersMayChange(ball);
      state.striker = unknown ? null : ball.batter;
      state.nonStriker = unknown ? null : ball.nonStriker;
      state.currentBowler = ball.isLegal && ball.score.legalBalls % 6 === 0 ? null : ball.bowler;
      state.recentDeliveries.push(ball);
      if (state.recentDeliveries.length > 200) state.recentDeliveries.shift();
      state.lastProcessedSeq = ball.seq;
    },
    updateCommentary(state, { payload }: PayloadAction<{ matchId: string; seq: number; commentary: string; source?: "AI" | "DETERMINISTIC" }>) {
      if (state.match?.id !== payload.matchId) return;
      const ball = state.recentDeliveries.find((item) => item.seq === payload.seq);
      if (ball) {
        ball.commentary = payload.commentary;
        ball.commentarySource = payload.source ?? "AI";
        ball.commentaryStatus = "GENERATED";
      }
    },
  },
});

export const {
  resetMatch, showCachedScore, initializeMatch, rebaseMatch, refreshDetails, receiveBall, updateCommentary,
} = matchSlice.actions;
export default matchSlice.reducer;
