import { History } from "lucide-react";
import type { PredictionData } from "../../features/predictions/usePredictions";
import { EmptyState } from "../common/EmptyState";
import { RetryButton } from "../common/ErrorState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { bucketLabel } from "./PredictionOptions";
import { resultLabel } from "./PredictionResult";

export function PredictionHistory({ data }: { data: PredictionData }) {
  const { picks, history, live } = data;
  return (
    <section className="panel" aria-label="Prediction history">
      <div className="panel-heading">
        <History size={19} className="text-primary" aria-hidden="true" />
        <h2>My predictions</h2>
        {!!picks?.length && <span className="panel-meta">Newest first</span>}
      </div>
      {!live && <p className="px-4 pb-4 text-xs text-amber-200">History may be out of date.</p>}
      {history.isError && <div className="flex items-center justify-between gap-2 px-4 pb-4 text-sm text-amber-200">
        <p role="alert">History unavailable.</p><RetryButton onRetry={history.refetch} />
      </div>}
      {!picks && history.isFetching && <LoadingSkeleton kind="players" />}
      {picks?.length === 0 && <EmptyState>Your picks for this match will appear here.</EmptyState>}
      <ol>
        {picks?.slice().reverse().map((entry) => {
          const result = resultLabel(entry);
          return (
            <li key={entry.id} className="space-y-2 border-t border-line px-4 py-4 text-sm sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>Innings {entry.innings} · Over {entry.over}</strong>
                <span className={`text-xs font-semibold sm:text-sm ${result.color}`}>{result.text}</span>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-slate-300">
                <span>Your pick <b className="text-ink">{bucketLabel(entry.bucket)}</b></span>
                <span>Actual {entry.actualRuns === null ? "—" : `${entry.actualRuns} runs`}</span>
                <span>Bucket {entry.actualBucket ? bucketLabel(entry.actualBucket) : "—"}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
