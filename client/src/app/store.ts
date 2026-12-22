import { combineReducers, configureStore, type Middleware } from "@reduxjs/toolkit";
import auth, { logout } from "../features/auth/authSlice";
import connection from "../features/connection/connectionSlice";
import match from "../features/match/matchSlice";
import { websocketMiddleware } from "../middleware/websocketMiddleware";
import { baseApi } from "../services/baseApi";

const reducer = combineReducers({
  auth, match, connection,
  [baseApi.reducerPath]: baseApi.reducer,
});

export type RootState = ReturnType<typeof reducer>;

const clearSessionCache: Middleware = ({ dispatch }) => (next) => (action) => {
  const result = next(action);
  if (logout.match(action)) dispatch(baseApi.util.resetApiState());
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
