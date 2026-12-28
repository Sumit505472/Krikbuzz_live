import { loadScorecard } from "../features/match/scorecardStore";
import { createAction, type Middleware, type ThunkDispatch, type UnknownAction } from "@reduxjs/toolkit";
import type { RootState } from "../app/store";
import {
  connectionChanged, deliveryProcessed, disconnected, socketOpened, type ConnectionStatus,
} from "../features/connection/connectionSlice";
import { clearScore, loadScore, saveScore } from "../features/match/matchCache";
import {
  restoreScorecard, receiveReplay, initializeMatch, playersMayChange, rebaseMatch, receiveBall, refreshDetails, resetMatch, showCachedScore, updateCommentary,
} from "../features/match/matchSlice";
import { matchSocketUrl } from "../services/config";
import type { Ball, MatchSnapshot } from "../services/contracts";
import { matchApi } from "../services/matchApi";
import { count, isBall, isCommentaryUpdate, isLeaderboardUpdate, isSnapshot, isSummaryUpdate, record } from "../services/validation";
import type { LeaderboardUpdate } from "../services/leaderboardApi";
import { standingsReceived } from "../features/predictions/leaderboardSlice";
import { readChatEvent } from "../services/chatApi";
import { messageReceived } from "../features/chat/chatSlice";

export const connectToMatch = createAction<string>("socket/connect");
export const disconnectFromMatch = createAction("socket/disconnect");
export const reconnectToMatch = createAction("socket/reconnect");

export function reconnectDelay(attempt: number) {
  const base = 1000 * 2 ** Math.min(attempt - 1, 5);
  return Math.min(30_000, Math.round(base * (0.8 + Math.random() * 0.4)));
}

const MAX_REPLAY = 12;

type Dispatch = ThunkDispatch<RootState, undefined, UnknownAction>;

export const websocketMiddleware: Middleware<{}, RootState, Dispatch> = ({ dispatch, getState }) => {
  // Per-store resources. Only this generation may apply network results.
  let selected: string | null = null;
  let generation = 0;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let request: { abort(): void } | undefined;
  let attempts = 0;
  let rebase = false;
  let rejectedCursor = false;
  let gapCursor: number | null = null;
  let pendingBoard: LeaderboardUpdate | undefined;

  const cursor = () => getState().match.lastProcessedSeq;
  const status = (status: ConnectionStatus, error?: string) =>
    dispatch(connectionChanged({ status, attempts, error }));

  function stopTransport() {
    generation++;
    clearTimeout(retry);
    clearTimeout(refresh);
    refresh = retry = undefined;
    pendingBoard = undefined;
    request?.abort();
    request = undefined;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      socket = undefined;
    }
  }

  function offline() {
    stopTransport();
    const id = selected;
    const version = generation;
    const match = getState().match;
    if (id && !match.savedCard) {
      if (match.initialization === "idle") {
        const cached = loadScore(id);
        if (cached) dispatch(showCachedScore(cached));
      }
      if (typeof indexedDB !== "undefined") {
        void loadScorecard(id).then(saved => {
          if (saved && version === generation && !navigator.onLine) dispatch(restoreScorecard(saved));
        });
      }
    }
    status("OFFLINE", "You’re offline. The score will catch up when you reconnect.");
  }

  function scheduleRetry(message: string) {
    stopTransport();
    if (!navigator.onLine) return offline();
    attempts++;
    if (attempts > 8) return status("ERROR", "Unable to reconnect. Retry when the server is available.");
    status("RECONNECTING", message);
    retry = setTimeout(() => restart(), reconnectDelay(attempts));
  }

  function snapshot(id: string) {
    const query = dispatch(matchApi.endpoints.getMatch.initiate(id, { subscribe: false, forceRefetch: true }));
    request = query;
    return query.unwrap().then((data) => {
      if (!isSnapshot(data, id)) throw new Error("Invalid match snapshot");
      return data;
    }).finally(() => {
      if (request === query) request = undefined;
    });
  }

  // A details read may race a delivery. Only update players at the
  // already applied sequence. The socket owns progress while connected.
  function queueDetails(id: string, version: number, delay = 150) {
    clearTimeout(refresh);
    refresh = setTimeout(async () => {
      if (version !== generation) return;
      if (request) return queueDetails(id, version);
      try {
        const data = await snapshot(id);
        if (version !== generation || data.currentSeq !== cursor()) return;
        dispatch(refreshDetails(data));
        saveScore(getState().match);
        if (getState().connection.error) status("LIVE");
      } catch {
        if (version !== generation) return;
        status(getState().connection.status, "Unable to refresh match details. Retrying.");
        queueDetails(id, version, 3000);
      }
    }, delay);
  }

  // A standings snapshot can wait for a delivery, but never requests replay.
  function flushBoard() {
    if (!pendingBoard || pendingBoard.throughSeq > cursor()) return;
    const event = pendingBoard;
    pendingBoard = undefined;
    if (event.matchRunId === getState().match.matchRunId) dispatch(standingsReceived(event));
  }

  function open(id: string, version: number, resuming: boolean, head: MatchSnapshot) {
    const since = cursor();
    let through = head.currentSeq;
    const ws = new WebSocket(matchSocketUrl(id, since), "krikbuzz.live.v1");
    const batch: Ball[] = [];
    socket = ws;
    ws.onopen = () => {
      if (version !== generation) return;
      dispatch(socketOpened(Date.now()));
      // Summary changes have no delivery sequence and are not part of ball replay.
      if (resuming) dispatch(matchApi.util.invalidateTags([{ type: "Summaries", id }]));
      status(through > since ? "SYNCING" : "LIVE");
    };
    ws.onmessage = ({ data }) => {
      if (version !== generation || typeof data !== "string") return;
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        return;
      }
      // The hub announces SQL replay ranges only to the dashboard, including
      // a commit racing the initial snapshot and in-place gap repair.
      if (record(value) && value.type === "replay" && count(value.throughSeq)) {
        if (value.throughSeq - cursor() > MAX_REPLAY) return restart(true);
        through = Math.max(through, value.throughSeq);
        if (through > cursor()) status("SYNCING");
        return;
      }
      if (record(value) && value.type === "chat_message") {
        const message = readChatEvent(value, id);
        if (message) dispatch(messageReceived({ message, mine: getState().auth.user?.id === message.user.id }));
        return;
      }
      if (isCommentaryUpdate(value, id)) {
        if (value.matchRunId !== getState().match.matchRunId) return;
        dispatch(updateCommentary({
          matchId: value.matchId,
          seq: value.seq,
          commentary: value.commentary,
          source: value.source,
        }));
        return;
      }
      if (isSummaryUpdate(value, id)) {
        dispatch(matchApi.util.invalidateTags([{ type: "Summaries", id }]));
        return;
      }
      if (isLeaderboardUpdate(value, id)) {
        const { match, leaderboard } = getState();
        if (value.matchRunId !== match.matchRunId || value.throughSeq < since ||
            value.throughSeq <= (pendingBoard?.throughSeq ?? leaderboard.latest?.throughSeq ?? 0)) return;
        pendingBoard = value;
        flushBoard();
        return;
      }
      const last = batch.at(-1)?.seq ?? cursor();
      if (!isBall(value, id) || value.seq <= last) return;
      if (value.seq !== last + 1) {
        const repeated = gapCursor === cursor();
        gapCursor = cursor();
        restart(repeated);
        return;
      }

      const previous = getState().match;
      const replaying = value.seq <= through;
      if (replaying) {
        batch.push(value);
        if (value.seq < through) return;
        dispatch(receiveReplay({ balls: batch.splice(0), head: value.seq === head.currentSeq ? head : undefined }));
      } else {
        dispatch(receiveBall(value));
      }
      if (version !== generation || cursor() !== value.seq) return;
      if (previous.matchRunId !== value.matchRunId) pendingBoard = undefined;
      flushBoard();
      attempts = 0;
      rejectedCursor = false;
      gapCursor = null;
      dispatch(deliveryProcessed(Date.now()));
      if (replaying) status("LIVE");
      if (value.seq > head.currentSeq && (replaying || playersMayChange(value) || value.innings === 2 ||
          previous.matchRunId !== value.matchRunId || previous.innings !== value.innings)) {
        queueDetails(id, version);
      }
      saveScore(getState().match);
    };
    ws.onerror = () => {
      if (version === generation) scheduleRetry("Live connection unavailable. Retrying.");
    };
    ws.onclose = ({ code }) => {
      if (version !== generation) return;
      if (code === 1008) {
        if (rejectedCursor) {
          stopTransport();
          status("ERROR", "The server rejected the refreshed score. Retry to reload the match.");
          return;
        }
        rejectedCursor = rebase = true;
        clearScore(id);
        restart();
        return;
      }
      scheduleRetry(code === 1013 ? "Server busy. Retrying shortly." : "Connection lost. Retrying.");
    };
  }

  function restart(forceSnapshot = false) {
    if (!selected) return;
    if (!navigator.onLine) return offline();
    stopTransport();
    const version = generation;
    const id = selected;
    const previous = getState().match;
    const resuming = previous.initialization === "ready" && !rebase;
    // A saved card is an offline view, never the online bootstrap cursor.
    if (previous.initialization === "cached") dispatch(resetMatch());
    status(resuming || rebase ? "SYNCING" : "CONNECTING");
    // StrictMode may mount, clean up and mount again in the same turn.
    void Promise.resolve().then(async () => {
      if (version !== generation) return;
      try {
        const data = await snapshot(id);
        if (version !== generation) return;
        const gap = data.currentSeq - previous.lastProcessedSeq;
        // Preserve the last contiguous cursor for small in-memory reconnects.
        // Never replay across runs, from an offline card or through a large gap.
        const replay = resuming && !forceSnapshot && previous.lastProcessedSeq > 0 &&
          previous.matchRunId === data.currentMatchRunId && gap > 0 && gap <= MAX_REPLAY;
        if (!replay) {
          dispatch(rebase ? rebaseMatch(data) : initializeMatch(data));
          rebase = false;
          saveScore(getState().match);
        }
        if (version === generation) open(id, version, resuming, data);
      } catch (error) {
        if (version !== generation) return;
        if (record(error) && error.status === 404) {
          status("ERROR", "Match not found.");
          return;
        }
        scheduleRetry("Unable to load the match. Retrying.");
      }
    });
  }

  function online() {
    if (getState().connection.status === "OFFLINE") restart();
  }

  function disconnect() {
    stopTransport();
    selected = null;
    attempts = 0;
    gapCursor = null;
    rebase = rejectedCursor = false;
    window.removeEventListener("offline", offline);
    window.removeEventListener("online", online);
    dispatch(disconnected());
  }

  return (next) => (action) => {
    const result = next(action);
    if (connectToMatch.match(action) && action.payload !== selected) {
      disconnect();
      selected = action.payload;
      dispatch(resetMatch());
      window.addEventListener("offline", offline);
      window.addEventListener("online", online);
      restart();
    } else if (disconnectFromMatch.match(action)) {
      disconnect();
    } else if (reconnectToMatch.match(action) && selected) {
      attempts = 0;
      if (getState().connection.status === "ERROR") {
        rebase = rejectedCursor && getState().match.initialization === "ready";
        rejectedCursor = false;
      }
      restart();
    }
    return result;
  };
};
