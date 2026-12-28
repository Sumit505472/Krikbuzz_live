import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { LeaderboardUpdate } from "../../services/leaderboardApi";
import { socketOpened } from "../connection/connectionSlice";
import { initializeMatch, rebaseMatch, receiveBall, receiveReplay, refreshDetails, resetMatch } from "../match/matchSlice";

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
      .addCase(initializeMatch, (state) => { state.latest = null; })
      .addCase(refreshDetails, (state, { payload }) => {
        if (state.latest?.matchRunId !== payload.currentMatchRunId) state.latest = null;
      })
      .addCase(receiveReplay, (state, { payload }) => {
        if (state.latest?.matchRunId !== payload.balls.at(-1)?.matchRunId) state.latest = null;
      })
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
