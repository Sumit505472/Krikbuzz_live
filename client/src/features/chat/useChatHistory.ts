import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import type { AppDispatch, RootState } from "../../app/store";
import { chatApi, type ChatMessage } from "../../services/chatApi";
import { record } from "../../services/validation";
import { CHAT_LIMIT, historyFailed, historyLoaded, historyStarted } from "./chatSlice";

export function loadChatHistory(kind: "latest" | "older" = "latest") {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    const { matchId, connection, loading, nextCursor, boundary, loaded, ids } = getState().chat;
    const older = kind === "older";
    if (!matchId || !connection || loading || (older && (!nextCursor || ids.length >= CHAT_LIMIT))) return;
    const current = () => {
      const chat = getState().chat;
      return chat.matchId === matchId && chat.connection === connection && chat.loading === kind;
    };
    dispatch(historyStarted(kind));
    const rows: ChatMessage[] = [];
    let before = older ? nextCursor! : undefined;
    try {
      // Reconnect walks backwards through the entire boundary timestamp. Merge
      // once, so multiple pages don't cause a sequence of scroll jumps.
      while (current()) {
        const page = await dispatch(chatApi.endpoints.getChatHistory.initiate(
          { matchId, before, connection }, { subscribe: false, forceRefetch: true },
        )).unwrap();
        if (!current()) return;
        if (page.hasMore && page.nextCursor === before) throw new Error("Chat cursor did not advance");
        rows.push(...page.messages);
        const overlap = boundary && Date.parse(page.messages[0]?.createdAt) < Date.parse(boundary);
        if (older || !loaded || overlap || !page.hasMore || rows.length >= CHAT_LIMIT) {
          dispatch(historyLoaded({ ...page, messages: rows, userId: getState().auth.user?.id }));
          return;
        }
        before = page.nextCursor!;
      }
    } catch (error) {
      if (current()) dispatch(historyFailed(record(error) && error.status === 404 ? "missing" : kind));
    }
  };
}

export function useChatHistory() {
  const dispatch = useAppDispatch();
  const connection = useAppSelector((state) => state.chat.connection);
  const matchId = useAppSelector((state) => state.chat.matchId);
  useEffect(() => {
    if (matchId && connection) void dispatch(loadChatHistory());
  }, [dispatch, matchId, connection]);
}
