import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { LeaderboardUpdate } from "../../services/leaderboardApi";
import { socketOpened } from "../connection/connectionSlice";
import { rebaseMatch, receiveBall, resetMatch } from "../match/matchSlice";

export interface LeaderboardState {
  connection: number;
  latest: LeaderboardUpdate | null;
}

const initialState: LeaderboardState = { connection: 0, latest: null };

const leaderboard = createSlice({
  name: "leaderboard",
  initialState,
  reducers: {
    standingsReceived(state, { payload }: PayloadAction<LeaderboardUpdate>) {
      if (state.latest && payload.throughSeq <= state.latest.throughSeq) return;
      state.latest = payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(resetMatch, () => initialState)
      .addCase(rebaseMatch, () => initialState)
      .addCase(socketOpened, (state) => {
        state.connection++;
        // The reconnect REST snapshot supersedes pre-disconnect notifications.
        state.latest = null;
      })
      .addCase(receiveBall, (state, { payload }) => {
        if (state.latest && state.latest.matchRunId !== payload.matchRunId) state.latest = null;
      });
  },
});

export const { standingsReceived } = leaderboard.actions;
export default leaderboard.reducer;
