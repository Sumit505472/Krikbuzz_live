import { combineReducers, configureStore, type Middleware } from "@reduxjs/toolkit";
import auth, { logout, setCredentials } from "../features/auth/authSlice";
import leaderboard from "../features/predictions/leaderboardSlice";
import chat from "../features/chat/chatSlice";
import connection from "../features/connection/connectionSlice";
import match from "../features/match/matchSlice";
import { websocketMiddleware } from "../middleware/websocketMiddleware";
import { baseApi } from "../services/baseApi";

const reducer = combineReducers({
  auth, match, connection, leaderboard, chat,
  [baseApi.reducerPath]: baseApi.reducer,
});

export type RootState = ReturnType<typeof reducer>;

const clearSessionCache: Middleware<{}, RootState> = ({ dispatch, getState }) => (next) => (action) => {
  const switching = setCredentials.match(action) && getState().auth.user !== null;
  const result = next(action);
  if (logout.match(action) || switching) dispatch(baseApi.util.resetApiState());
  return result;
};

export function createAppStore() {
  return configureStore({
    reducer,
    middleware: (defaults) => defaults().concat(baseApi.middleware, clearSessionCache, websocketMiddleware),
  });
}

export const store = createAppStore();
export type AppDispatch = typeof store.dispatch;
