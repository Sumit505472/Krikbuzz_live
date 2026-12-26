import { createAction, type Middleware, type ThunkDispatch, type UnknownAction } from "@reduxjs/toolkit";
import type { RootState } from "../app/store";
import {
  connectionChanged, deliveryProcessed, disconnected, socketOpened, type ConnectionStatus,
} from "../features/connection/connectionSlice";
import { clearScore, loadScore, saveScore } from "../features/match/matchCache";
import {
  initializeMatch, playersMayChange, rebaseMatch, receiveBall, refreshDetails, resetMatch, showCachedScore, updateCommentary,
} from "../features/match/matchSlice";
import { matchSocketUrl } from "../services/config";
import type { Ball } from "../services/contracts";
import { matchApi } from "../services/matchApi";
import { isBall, isCommentaryUpdate, isLeaderboardUpdate, isSnapshot, isSummaryUpdate, record } from "../services/validation";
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

type Dispatch = ThunkDispatch<RootState, unknown, UnknownAction>;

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
  let target = 0;
  let checkingBoundary = false;
  let pendingBoard: LeaderboardUpdate | undefined;

  const cursor = () => getState().match.lastProcessedSeq;
  const status = (status: ConnectionStatus, error?: string) =>
    dispatch(connectionChanged({ status, attempts, error }));

  function stopTransport() {
    generation++;
    clearTimeout(retry);
    clearTimeout(refresh);
    refresh = retry = undefined;
    checkingBoundary = false;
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
    status("OFFLINE", "You’re offline. The score will catch up when you reconnect.");
  }

  function scheduleRetry(message: string) {
    stopTransport();
    if (!navigator.onLine) return offline();
    attempts++;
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

  // Coalesce player changes across rapid replay frames. Never move the cursor
  // with a details request, even if PostgreSQL is ahead of the socket.
  function queueDetails(id: string, version: number, delay = 150) {
    clearTimeout(refresh);
    refresh = setTimeout(async () => {
      if (version !== generation) return;
      if (request) return queueDetails(id, version);
      try {
        const data = await snapshot(id);
        if (version !== generation) return;
        const checking = checkingBoundary;
        checkingBoundary = false;
        if (data.currentSeq > cursor()) {
          target = Math.max(target, data.currentSeq);
          status("SYNCING");
        } else {
          if (data.currentSeq === cursor()) {
            dispatch(refreshDetails(data));
            saveScore(getState().match);
          } else if (checking) {
            // Replay passed the requested boundary while its response was in flight.
            queueDetails(id, version);
          }
          if (cursor() >= target) status("LIVE");
        }
      } catch {
        if (version !== generation) return;
        status(checkingBoundary || cursor() < target ? "SYNCING" : "LIVE", "Unable to refresh match details. Retrying.");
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

  function apply(ball: Ball, version: number) {
    const previous = getState().match;
    dispatch(receiveBall(ball));
    if (version !== generation || cursor() !== ball.seq) return;
    if (previous.matchRunId !== ball.matchRunId) pendingBoard = undefined;
    flushBoard();
    attempts = 0;
    rejectedCursor = false;
    gapCursor = null;
    dispatch(deliveryProcessed(Date.now()));
    const caughtUp = target > 0 && cursor() >= target;
    if (caughtUp) target = 0;
    if (socket && !target && !checkingBoundary && getState().connection.status !== "LIVE") status("LIVE");
    if (socket && !checkingBoundary && !target && (caughtUp || playersMayChange(ball) || ball.innings === 2 ||
        previous.matchRunId !== ball.matchRunId || previous.innings !== ball.innings)) {
      queueDetails(ball.matchId, version);
    }
    saveScore(getState().match);
  }

  async function recoverByRest(id: string, version: number) {
    const query = dispatch(matchApi.endpoints.getBalls.initiate(
      { matchId: id, since: cursor() }, { subscribe: false, forceRefetch: true },
    ));
    request = query;
    const { balls } = await query.unwrap();
    if (version !== generation) return;
    request = undefined;
    for (const ball of balls) {
      if (!isBall(ball, id) || ball.seq !== cursor() + 1) throw new Error("Invalid replay");
      apply(ball, version);
    }
    if (cursor() < target) throw new Error("Incomplete replay");
  }

  function open(id: string, version: number, resuming: boolean) {
    const since = cursor();
    const ws = new WebSocket(matchSocketUrl(id, since));
    socket = ws;
    ws.onopen = () => {
      if (version !== generation) return;
      dispatch(socketOpened(Date.now()));
      // Summary changes have no delivery sequence and are not part of ball replay.
      if (resuming) dispatch(matchApi.util.invalidateTags([{ type: "Summaries", id }]));
      // No sync-complete frame exists. Compare a reconnect with a fresh boundary.
      checkingBoundary = resuming && target <= cursor();
      status(checkingBoundary || target > cursor() ? "SYNCING" : "LIVE");
      if (checkingBoundary) queueDetails(id, version, 0);
    };
    ws.onmessage = ({ data }) => {
      if (version !== generation || typeof data !== "string") return;
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        return;
      }
      if (record(value) && value.type === "chat_message") {
        const message = readChatEvent(value, id);
        if (message) dispatch(messageReceived({ message, mine: getState().auth.user?.id === message.user.id }));
        return;
      }
      if (isCommentaryUpdate(value, id)) {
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
      if (!isBall(value, id) || value.seq <= cursor()) return;
      if (value.seq !== cursor() + 1) {
        target = Math.max(target, value.seq);
        const repeated = gapCursor === cursor();
        gapCursor = cursor();
        restart(repeated);
        return;
      }
      apply(value, version);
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
        target = 0;
        clearScore(id);
        restart();
        return;
      }
      scheduleRetry(code === 1013 ? "Server busy. Retrying shortly." : "Connection lost. Retrying.");
    };
  }

  function restart(fallback = false) {
    if (!selected) return;
    if (!navigator.onLine) return offline();
    stopTransport();
    const version = generation;
    const id = selected;
    const resuming = getState().match.initialization === "ready" && !rebase;
    status(resuming || rebase ? "SYNCING" : "CONNECTING");
    // StrictMode may mount, clean up and mount again in the same turn.
    void Promise.resolve().then(async () => {
      if (version !== generation) return;
      try {
        if (!resuming) {
          const data = await snapshot(id);
          if (version !== generation) return;
          dispatch(rebase ? rebaseMatch(data) : initializeMatch(data));
          rebase = false;
          saveScore(getState().match);
        } else if (fallback) {
          await recoverByRest(id, version);
        }
        if (version === generation) open(id, version, resuming);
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
    attempts = target = 0;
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
      const cached = loadScore(selected);
      if (cached) dispatch(showCachedScore(cached));
      window.addEventListener("offline", offline);
      window.addEventListener("online", online);
      restart();
    } else if (disconnectFromMatch.match(action)) {
      disconnect();
    } else if (reconnectToMatch.match(action) && selected) {
      attempts = 0;
      if (getState().connection.status === "ERROR") {
        rebase = getState().match.initialization === "ready";
        rejectedCursor = false;
      }
      restart();
    }
    return result;
  };
};
