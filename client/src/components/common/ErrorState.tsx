import { AlertCircle, RefreshCw, WifiOff } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { reconnectToMatch } from "../../middleware/websocketMiddleware";
import { UpdatedTime } from "./ConnectionIndicator";

export function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-current/30 px-4 text-sm font-semibold transition-colors hover:bg-white/10"
      type="button" onClick={onRetry}>
      <RefreshCw size={15} aria-hidden="true" />Retry
    </button>
  );
}

export function ErrorState() {
  const dispatch = useAppDispatch();
  const { status, error } = useAppSelector((state) => state.connection);
  const { match, savedSeq, lastProcessedSeq, cachedAt } = useAppSelector(state => state.match);
  const offline = status === "OFFLINE";
  const syncing = status === "SYNCING" && !!cachedAt;
  const failed = status === "ERROR";
  if (!syncing && !offline && !failed && !error && status !== "RECONNECTING") return null;
  const Icon = offline ? WifiOff : AlertCircle;
  return (
    <div className={`mb-5 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 sm:gap-4 ${failed
      ? "border-red-400/30 bg-red-950/30 text-red-300" : "border-amber-400/30 bg-amber-950/25 text-amber-200"}`}>
      <Icon aria-hidden="true" size={21} className="hidden sm:block" />
      <div className="min-w-36 flex-1 text-sm">
        <p role="alert" className="font-semibold">
          {offline && cachedAt && savedSeq === lastProcessedSeq ? "You're offline — showing the last saved scorecard." :
            offline ? "Offline" : syncing ? "Reconnecting — synchronizing the saved scorecard" : failed ? "Match unavailable" : status === "RECONNECTING" ? "Reconnecting" : "Update delayed"}
        </p>
        <p className="mt-1 text-xs leading-5 text-slate-300 sm:text-sm">
          {offline && !match ? "Open this match online first to save its scorecard for offline use." :
            offline ? "Offline mode · Reconnect to sign in, predict, chat or ask the assistant." :
            syncing ? "Checking the latest score and missed deliveries." : error ?? "Waiting for the connection to return."}
        </p>
        <span className="text-xs text-slate-300">{cachedAt
          ? <time dateTime={new Date(cachedAt).toISOString()}>Last saved {new Date(cachedAt).toLocaleString()}</time>
          : <UpdatedTime />}</span>
      </div>
      <RetryButton onRetry={() => dispatch(reconnectToMatch())} />
    </div>
  );
}
