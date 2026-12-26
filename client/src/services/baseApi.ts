import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { logout, requestAuthentication, type AuthState } from "../features/auth/authSlice";
import { apiUrl } from "./config";

const protectedEndpoints = new Set(["getMe", "simulate", "getMyPredictions", "getMyRank", "submitPrediction", "sendChat", "askMatch"]);
export const authState = (state: unknown) => (state as { auth: AuthState }).auth;

const request = fetchBaseQuery({
  baseUrl: apiUrl,
  cache: "no-store",
  timeout: 10_000,
  prepareHeaders(headers, { getState, endpoint }) {
    const { token } = authState(getState());
    if (token && protectedEndpoints.has(endpoint)) headers.set("Authorization", `Bearer ${token}`);
    return headers;
  },
});

export const baseApi = createApi({
  reducerPath: "api",
  tagTypes: ["Summaries"],
  async baseQuery(args: Parameters<typeof request>[0], api, options) {
    const connection = (api.getState() as { connection: { status: string } }).connection;
    if (api.type === "mutation" && (!navigator.onLine || connection.status === "OFFLINE")) {
      return { error: { status: "CUSTOM_ERROR" as const, error: "Reconnect to submit." } };
    }
    const session = authState(api.getState()).session;
    const result = await request(args, api, options);
    if (result.error?.status === 401 && protectedEndpoints.has(api.endpoint) &&
        session === authState(api.getState()).session) {
      api.dispatch(logout());
      api.dispatch(requestAuthentication("Your session expired. Sign in again to continue."));
    }
    return result;
  },
  endpoints: (build) => ({
    getHealth: build.query<{ status: "ok" }, void>({ query: () => "health" }),
  }),
});

export const { useGetHealthQuery } = baseApi;
