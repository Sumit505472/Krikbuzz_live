import { useState } from "react";
import { ChevronDown, MessageCircle, ShieldCheck } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { loadChatHistory } from "../../features/chat/useChatHistory";
import { RetryButton } from "../common/ErrorState";

export function ChatStatus() {
  const [open, setOpen] = useState(false);
  const dispatch = useAppDispatch();
  const status = useAppSelector((state) => state.connection.status);
  const error = useAppSelector((state) => state.chat.historyError);
  const live = status === "LIVE";
  const offline = status === "OFFLINE";
  const label = live ? "Live" : offline ? "Offline" : status === "ERROR" ? "Unavailable" : "Syncing";
  return (
    <div className="shrink-0 border-b border-line">
      <div className="panel-heading gap-2 max-sm:px-3">
        <MessageCircle size={19} className="text-green-400" aria-hidden="true" />
        <h2>Fan Chat</h2>
        <span role="status" className={`flex items-center gap-1.5 text-xs font-semibold ${live ? "text-green-400" : "text-amber-300"}`}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{label}
        </span>
        <button type="button" aria-expanded={open} aria-controls="chat-guidelines" aria-label="Community guidelines"
          className="ml-auto flex min-h-11 items-center gap-1 text-xs font-medium text-slate-300 hover:text-white"
          onClick={() => setOpen(!open)}>
          <ShieldCheck size={16} aria-hidden="true" /><span className="max-[360px]:sr-only">Guidelines</span>
          <ChevronDown size={14} aria-hidden="true" className={open ? "rotate-180" : ""} />
        </button>
      </div>
      <p hidden={!open} id="chat-guidelines" className="px-4 pb-3 text-xs leading-5 text-slate-300 sm:px-5">
        Talk cricket and respect other fans. Avoid abuse, threats and personal details. Messages are checked before posting.
      </p>
      {offline ? <p role="status" className="px-4 pb-3 text-xs text-amber-200">You’re offline. Your draft will stay here.</p> :
        error && <div className="flex items-center justify-between gap-2 px-4 pb-2 text-sm text-amber-200">
          <span role="alert">{error === "missing" ? "Match unavailable." : error === "older"
            ? "Couldn’t load older messages." : "Couldn’t refresh chat."}</span>
          <RetryButton onRetry={() => void dispatch(loadChatHistory(error === "older" ? "older" : "latest"))} />
        </div>}
    </div>
  );
}
