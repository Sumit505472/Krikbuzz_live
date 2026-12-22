import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Credentials, User } from "../../services/contracts";

export interface AuthState {
  user: User | null;
  token: string | null;
  status: "anonymous" | "authenticated";
  session: number;
}

const initialState: AuthState = { user: null, token: null, status: "anonymous", session: 0 };

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials(state, { payload }: PayloadAction<Credentials>) {
      state.user = payload.user;
      state.token = payload.token;
      state.status = "authenticated";
      state.session++;
    },
    logout(state) {
      return { ...initialState, session: state.session + 1 };
    },
    updateUser(state, { payload }: PayloadAction<User>) {
      if (state.user?.id === payload.id) state.user = payload;
    },
  },
});

export const { setCredentials, logout, updateUser } = authSlice.actions;
export default authSlice.reducer;
