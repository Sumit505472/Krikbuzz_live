import { setCredentials, updateUser } from "../features/auth/authSlice";
import { authState, baseApi } from "./baseApi";
import type { Credentials, User } from "./contracts";

interface LoginInput { email: string; password: string }

export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => {
    function authenticate<T extends LoginInput>(path: "login" | "signup") {
      return build.mutation<Credentials, T>({
        query: (body) => ({ url: `auth/${path}`, method: "POST", body }),
        onQueryStarted(_, { getState, dispatch, queryFulfilled }) {
          const session = authState(getState()).session;
          void queryFulfilled.then(({ data }) => {
            if (session === authState(getState()).session) dispatch(setCredentials(data));
          }, () => { /* RTK Query exposes the mutation error to the caller. */ });
        },
      });
    }
    return {
      signup: authenticate<LoginInput & { name: string }>("signup"),
      login: authenticate<LoginInput>("login"),
      getMe: build.query<{ user: User }, void>({
        query: () => "auth/me",
        onQueryStarted(_, { getState, dispatch, queryFulfilled }) {
          const session = authState(getState()).session;
          void queryFulfilled.then(({ data }) => {
            if (session === authState(getState()).session) dispatch(updateUser(data.user));
          }, () => { /* Errors remain available on the query. */ });
        },
      }),
    };
  },
});

export const { useSignupMutation, useLoginMutation, useGetMeQuery } = authApi;
