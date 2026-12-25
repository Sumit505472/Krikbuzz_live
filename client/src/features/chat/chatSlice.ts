import { createEntityAdapter, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { chatApi, type ChatMessage, type ChatPage } from "../../services/chatApi";
import { record } from "../../services/validation";
import { logout, setCredentials } from "../auth/authSlice";
import { socketOpened } from "../connection/connectionSlice";
import { initializeMatch, resetMatch, showCachedScore } from "../match/matchSlice";

export const CHAT_LIMIT = 300;
const unavailable = "Chat is temporarily unavailable. Please try again.";

export const messages = createEntityAdapter<ChatMessage>({
  sortComparer: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
    (a.id === b.id ? 0 : a.id < b.id ? -1 : 1),
});

const initialState = messages.getInitialState({
  matchId: null as string | null,
  connection: 0,
  boundary: null as string | null,
  loaded: false,
  loading: null as "latest" | "older" | null,
  historyError: null as "latest" | "older" | "missing" | null,
  nextCursor: null as string | null,
  hasMore: false,
  unread: 0,
  draft: "",
  owner: null as string | null,
  revision: 0,
  pending: null as { id: string; revision: number } | null,
  error: null as string | null,
  retryAt: 0,
});

export type ChatState = typeof initialState;

function merge(state: ChatState, incoming: ChatMessage[]) {
  // addMany preserves a confirmed socket copy if an older HTTP read overlaps it.
  messages.addMany(state, incoming);
  if (state.ids.length <= CHAT_LIMIT) return false;
  messages.removeMany(state, state.ids.slice(0, -CHAT_LIMIT));
  state.hasMore = true;
  state.nextCursor = state.ids[0];
  return true;
}

const chat = createSlice({
  name: "chat",
  initialState,
  reducers: {
    messageReceived(state, { payload: { message, mine } }: PayloadAction<{ message: ChatMessage; mine: boolean }>) {
      if (message.matchId !== state.matchId || state.entities[message.id]) return;
      merge(state, [message]);
      if (!mine && state.entities[message.id]) state.unread++;
    },
    messagesViewed(state) { state.unread = 0; },
    draftEdited(state, { payload }: PayloadAction<{ text: string; userId: string }>) {
      state.draft = payload.text;
      state.owner = payload.userId;
      state.revision++;
      state.error = null;
    },
    historyStarted(state, { payload }: PayloadAction<"latest" | "older">) {
      state.loading = payload;
      state.historyError = null;
    },
    historyFailed(state, { payload }: PayloadAction<"latest" | "older" | "missing">) {
      state.loading = null;
      state.historyError = payload;
    },
    historyLoaded(state, { payload }: PayloadAction<ChatPage & { userId?: string }>) {
      const older = state.loading === "older";
      const oldest = state.ids[0];
      if (!older && state.loaded) {
        const boundary = state.boundary;
        state.unread += payload.messages.filter((row) =>
          !state.entities[row.id] && row.user.id !== payload.userId &&
          (!boundary || Date.parse(row.createdAt) >= Date.parse(boundary))).length;
      }
      const trimmed = merge(state, payload.messages);
      if (!trimmed && (older || !state.loaded || !oldest || oldest !== state.ids[0])) {
        state.hasMore = payload.hasMore;
        state.nextCursor = payload.nextCursor;
      }
      state.loading = null;
      state.loaded = true;
      state.boundary = null;
    },
  },
  extraReducers(builder) {
    builder.addCase(resetMatch, () => initialState)
      .addCase(initializeMatch, (state, { payload }) => { state.matchId = payload.match.id; })
      .addCase(showCachedScore, (state, { payload }) => { state.matchId = payload.match.id; })
      .addCase(socketOpened, (state) => {
        // Freeze the pre-reconnect boundary before the first new socket message.
        const last = state.ids.at(-1);
        if (state.loaded && last) state.boundary ??= state.entities[last].createdAt;
        state.connection++;
        state.loading = null;
        state.historyError = null;
      })
      .addCase(logout, (state) => {
        // The protected API logs out on 401. Retain a pending draft for that fan.
        if (!state.pending) state.draft = "";
        state.error = null;
      })
      .addCase(setCredentials, (state, { payload }) => {
        if (state.owner !== payload.user.id) {
          state.draft = "";
          state.pending = null;
          state.retryAt = 0;
          state.error = null;
        }
      })
      .addMatcher(chatApi.endpoints.sendChat.matchPending, (state, { meta }) => {
        if (meta.arg.originalArgs.matchId !== state.matchId) return;
        state.pending = { id: meta.requestId, revision: state.revision };
        state.error = null;
      })
      .addMatcher(chatApi.endpoints.sendChat.matchFulfilled, (state, { payload, meta }) => {
        if (state.matchId !== payload.matchId) return;
        merge(state, [payload]);
        if (state.pending?.id !== meta.requestId) return;
        if (state.pending.revision === state.revision) state.draft = "";
        state.pending = null;
      })
      .addMatcher(chatApi.endpoints.sendChat.matchRejected, (state, { payload, meta }) => {
        if (state.pending?.id !== meta.requestId) return;
        state.pending = null;
        switch (payload?.status) {
          case 400: state.error = "Check your message. Use up to 500 characters without control characters."; break;
          case 401: break; // baseApi opens the existing sign-in dialog.
          case 404: state.historyError = "missing"; break;
          case 422: state.error = "Your message doesn't meet our community guidelines."; break;
          case 429:
            if (record(payload.data) && typeof payload.data.retryAt === "number") state.retryAt = payload.data.retryAt;
            break;
          default: state.error = unavailable;
        }
      });
  },
});

export const { messageReceived, messagesViewed, draftEdited, historyStarted, historyFailed, historyLoaded } = chat.actions;
export default chat.reducer;
