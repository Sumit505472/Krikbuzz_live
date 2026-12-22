import { baseApi } from "./baseApi";
import type { Ball, MatchSnapshot, MatchSummary, Scorecard } from "./contracts";

const matchPath = (id: string) => `matches/${encodeURIComponent(id)}`;

export const matchApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getMatches: build.query<{ matches: MatchSummary[] }, void>({ query: () => "matches" }),
    getMatch: build.query<MatchSnapshot, string>({
      query: matchPath,
      keepUnusedDataFor: 0,
    }),
    getBalls: build.query<{ balls: Ball[] }, { matchId: string; since: number }>({
      query: ({ matchId, since }) => ({ url: `${matchPath(matchId)}/balls`, params: { since } }),
      keepUnusedDataFor: 0,
    }),
    getScorecard: build.query<Scorecard, string>({
      query: (id) => `${matchPath(id)}/scorecard`,
    }),
    simulate: build.mutation<Ball, string>({
      query: (id) => ({ url: `${matchPath(id)}/simulate`, method: "POST" }),
    }),
  }),
});

export const {
  useGetMatchesQuery, useGetMatchQuery, useGetBallsQuery, useGetScorecardQuery, useSimulateMutation,
} = matchApi;
