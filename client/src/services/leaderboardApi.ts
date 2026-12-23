import { baseApi } from "./baseApi";
import type { MatchQuery, PrivateQuery } from "./predictionApi";

interface Stats {
  totalPoints: number;
  correctPredictions: number;
  adjacentPredictions: number;
  totalPredictions: number;
  accuracy: number;
}
export interface LeaderboardEntry extends Stats {
  rank: number;
  userId: string;
  name: string;
}
export interface Standings {
  matchId: string;
  matchRunId: string | null;
  leaderboard: LeaderboardEntry[];
}
export interface LeaderboardUpdate extends Standings {
  type: "leaderboard_update";
  matchRunId: string;
  throughSeq: number;
}
export interface PersonalRank extends Stats {
  matchId: string;
  matchRunId: string | null;
  userId: string;
  rank: number | null;
  incorrectPredictions: number;
  pendingPredictions: number;
  voidPredictions: number;
}

const path = (id: string) => `matches/${encodeURIComponent(id)}/leaderboard`;

export const leaderboardApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getLeaderboard: build.query<Standings, MatchQuery>({
      query: ({ matchId }) => path(matchId),
      keepUnusedDataFor: 0,
    }),
    getMyRank: build.query<PersonalRank, PrivateQuery>({
      query: ({ matchId }) => path(matchId) + "/me",
      keepUnusedDataFor: 0,
    }),
  }),
});

export const { useGetLeaderboardQuery, useGetMyRankQuery } = leaderboardApi;
