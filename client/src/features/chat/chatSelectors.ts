import type { RootState } from "../../app/store";
import { messages } from "./chatSlice";

const selectChat = (state: RootState) => state.chat;
export const selectUnread = (state: RootState) => state.chat.unread;
export function selectHistoryStatus({ chat }: RootState) {
  const { loading, loaded, historyError, hasMore } = chat;
  return { loading, loaded, historyError, hasMore };
}
export function selectComposer({ chat }: RootState) {
  const { matchId, draft, pending, error, historyError, retryAt } = chat;
  return { matchId, draft, pending, error, historyError, retryAt };
}
export const { selectAll: selectMessages } = messages.getSelectors(selectChat);
