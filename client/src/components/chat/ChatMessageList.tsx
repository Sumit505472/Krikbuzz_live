import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, LoaderCircle } from "lucide-react";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { selectHistoryStatus, selectMessages, selectUnread } from "../../features/chat/chatSelectors";
import { CHAT_LIMIT, messagesViewed } from "../../features/chat/chatSlice";
import { loadChatHistory } from "../../features/chat/useChatHistory";
import { ChatMessage } from "./ChatMessage";
import { ChatEmptyState } from "./ChatEmptyState";

export function ChatMessageList() {
  const dispatch = useAppDispatch();
  const rows = useAppSelector(selectMessages);
  const unread = useAppSelector(selectUnread);
  const userId = useAppSelector((state) => state.auth.user?.id);
  const { loading, loaded, historyError, hasMore } = useAppSelector(selectHistoryStatus, shallowEqual);
  const online = useAppSelector((state) => state.connection.status === "LIVE");
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const [away, setAway] = useState(false);

  const markViewed = useCallback(() => {
    if (following.current && !document.hidden && unread) dispatch(messagesViewed());
  }, [dispatch, unread]);

  function rememberPosition() {
    const node = list.current!;
    const first = Array.from(node.querySelectorAll<HTMLElement>("li[data-message-id]"))
      .find((item) => item.offsetTop + item.offsetHeight > node.scrollTop);
    anchor.current = first ? { id: first.dataset.messageId!, offset: first.offsetTop - node.scrollTop } : null;
  }

  function scrollToLatest() {
    const node = list.current!;
    node.scrollTop = node.scrollHeight;
    following.current = true;
    anchor.current = null;
    setAway(false);
    markViewed();
  }

  useLayoutEffect(() => {
    const node = list.current!;
    const saved = anchor.current;
    if (following.current) node.scrollTop = node.scrollHeight;
    else if (saved) {
      // Keep the same visible row even if both ends of the list changed.
      const row = Array.from(node.querySelectorAll<HTMLElement>("li[data-message-id]"))
        .find((item) => item.dataset.messageId === saved.id);
      if (row) node.scrollTop = row.offsetTop - saved.offset;
    }
    markViewed();
  }, [rows, hasMore, markViewed]);

  useLayoutEffect(() => {
    const node = list.current!;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (following.current) node.scrollTop = node.scrollHeight;
    });
    observer?.observe(node);
    document.addEventListener("visibilitychange", markViewed);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", markViewed);
    };
  }, [markViewed]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={list} role="region" tabIndex={0} aria-label="Chat messages"
        className="relative h-full overflow-y-auto overscroll-contain px-3 py-4 [overflow-anchor:none] [scrollbar-width:thin] sm:px-5"
        onScroll={(event) => {
          const node = event.currentTarget;
          following.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 48;
          setAway(!following.current);
          if (following.current) {
            anchor.current = null;
            markViewed();
          } else rememberPosition();
        }}>
        {hasMore && (rows.length >= CHAT_LIMIT ?
          <p className="pb-4 text-center text-xs text-muted">Showing the latest {CHAT_LIMIT} messages</p> :
          <button type="button" disabled={!!loading || !online} className="mx-auto mb-2 flex min-h-11 items-center gap-2 text-xs font-semibold text-green-300 disabled:text-muted"
            onClick={() => {
              rememberPosition();
              following.current = false;
              void dispatch(loadChatHistory("older"));
            }}>
            {loading === "older" && <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden="true" />}
            Load older messages
          </button>)}
        {rows.length > 0 ? <ol className="space-y-4">
          {rows.map((row) => <ChatMessage key={row.id} message={row} mine={row.user.id === userId} />)}
        </ol> : !historyError && (loaded ? <ChatEmptyState /> : online && (
          <div className="space-y-5 motion-safe:animate-pulse" role="status" aria-label="Loading chat">
            {[0, 1, 2].map((n) => <div key={n} className="flex gap-3">
              <div className="size-9 rounded-full bg-elevated" />
              <div className={`h-16 rounded-2xl bg-elevated ${n === 1 ? "w-1/2" : "w-2/3"}`} />
            </div>)}
          </div>
        ))}
      </div>
      {away && <button type="button" onClick={scrollToLatest} aria-label="Scroll to latest messages"
        className="absolute bottom-3 left-1/2 flex min-h-10 -translate-x-1/2 items-center gap-2 rounded-full bg-green-400 px-4 text-xs font-bold whitespace-nowrap text-page shadow-lg">
        <ArrowDown size={15} aria-hidden="true" />{unread ? `New messages (${unread})` : "Latest"}
      </button>}
      <span className="sr-only" role="status">{away && unread > 0 ? `${unread} new messages` : ""}</span>
    </div>
  );
}
