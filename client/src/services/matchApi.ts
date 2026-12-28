import { baseApi } from "./baseApi";
import type { Ball, MatchAnalytics, MatchAssistantAnswer, MatchSnapshot, MatchSummary, MatchSummaryRecord, Scorecard } from "./contracts";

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
    getCommentary: build.query<{ balls: Ball[]; hasMore: boolean }, { matchId: string; runId: string; before: number }>({
      query: ({ matchId, runId, before }) => ({ url: `${matchPath(matchId)}/commentary`, params: { runId, before } }),
      keepUnusedDataFor: 0,
    }),
    getScorecard: build.query<Scorecard, string>({
      query: (id) => `${matchPath(id)}/scorecard?includeWickets=true`,
    }),
    getAnalytics: build.query<MatchAnalytics, string>({
      query: (id) => `${matchPath(id)}/analytics`,
    }),
    simulate: build.mutation<Ball, string>({
      query: (id) => ({ url: `${matchPath(id)}/simulate`, method: "POST" }),
    }),
    askMatch: build.mutation<MatchAssistantAnswer, { matchId: string; question: string }>({
      query: ({ matchId, question }) => ({
        url: `${matchPath(matchId)}/ai/ask`,
        method: "POST",
        body: { question },
      }),
    }),
    getSummaries: build.query<{ matchId: string; summaries: MatchSummaryRecord[] }, { matchId: string; runId?: string }>({
      query: ({ matchId, runId }) => ({ url: `${matchPath(matchId)}/summaries`, params: runId ? { runId } : undefined }),
      providesTags: (_result, _error, { matchId }) => [{ type: "Summaries", id: matchId }],
    }),
  }),
});

export const {
  useGetMatchesQuery, useGetMatchQuery, useGetBallsQuery, useGetScorecardQuery, useSimulateMutation, useAskMatchMutation, useGetSummariesQuery,
} = matchApi;
