import { baseApi } from "./baseApi";

export const buckets = ["0-5", "6-10", "11+"] as const;
export type Bucket = typeof buckets[number];

export interface MatchQuery {
  matchId: string;
  matchRunId: string | null;
  // Cache identity only. A request for an older revision cannot replace a new one.
  revision: string;
}
export interface PrivateQuery extends MatchQuery {
  userId: string;
  session: number;
}
export interface PredictionInput {
  innings: number;
  over: number;
  bucket: Bucket;
}
export interface Opportunity {
  matchId: string;
  matchRunId: string | null;
  innings: number | null;
  over: number | null;
  isOpen: boolean;
  availableBuckets: Bucket[];
  closedReason?: "MATCH_NOT_ACTIVE" | "NO_UPCOMING_OVER";
}
export interface Prediction extends PredictionInput {
  id: string;
  points: number | null;
}
export interface HistoryEntry extends Prediction {
  status: "pending" | "scored" | "void";
  scoredAt: string | null;
  submittedAt: string;
  actualRuns: number | null;
  actualBucket: Bucket | null;
}
export interface PredictionHistory {
  matchId: string;
  matchRunId: string | null;
  predictions: HistoryEntry[];
}

const path = (id: string) => `matches/${encodeURIComponent(id)}/predictions`;

export const predictionApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOpportunity: build.query<Opportunity, MatchQuery>({
      query: ({ matchId }) => path(matchId) + "/current",
      keepUnusedDataFor: 0,
    }),
    getMyPredictions: build.query<PredictionHistory & { session: number }, PrivateQuery>({
      query: ({ matchId }) => path(matchId) + "/me",
      transformResponse: (data: PredictionHistory, _meta, { session }) => ({ ...data, session }),
      keepUnusedDataFor: 0,
    }),
    submitPrediction: build.mutation<{ prediction: Prediction & { matchId: string } }, PredictionInput & { matchId: string }>({
      query: ({ matchId, innings, over, bucket }) => ({
        url: path(matchId), method: "POST", body: { innings, over, bucket },
      }),
    }),
  }),
});

export const { useGetOpportunityQuery, useGetMyPredictionsQuery, useSubmitPredictionMutation } = predictionApi;
