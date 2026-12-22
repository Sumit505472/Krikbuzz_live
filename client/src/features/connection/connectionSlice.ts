import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

export type ConnectionStatus = "DISCONNECTED" | "CONNECTING" | "SYNCING" |
  "LIVE" | "RECONNECTING" | "OFFLINE" | "ERROR";

export interface ConnectionState {
  status: ConnectionStatus;
  attempts: number;
  lastConnectedAt: number | null;
  lastDeliveryAt: number | null;
  error: string | null;
}

const initialState: ConnectionState = {
  status: "DISCONNECTED", attempts: 0, lastConnectedAt: null, lastDeliveryAt: null, error: null,
};

const connectionSlice = createSlice({
  name: "connection",
  initialState,
  reducers: {
    disconnected: () => initialState,
    connectionChanged(state, { payload }: PayloadAction<{
      status: ConnectionStatus; attempts?: number; error?: string;
    }>) {
      state.status = payload.status;
      state.attempts = payload.attempts ?? state.attempts;
      state.error = payload.error ?? null;
    },
    socketOpened(state, { payload }: PayloadAction<number>) {
      state.lastConnectedAt = payload;
    },
    deliveryProcessed(state, { payload }: PayloadAction<number>) {
      state.lastDeliveryAt = payload;
      state.attempts = 0;
    },
  },
});

export const { disconnected, connectionChanged, socketOpened, deliveryProcessed } = connectionSlice.actions;
export default connectionSlice.reducer;
