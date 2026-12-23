import { Medal } from "lucide-react";
import type { PredictionData } from "../../features/predictions/usePredictions";
import { RetryButton } from "../common/ErrorState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";

export function PersonalRankCard({ data }: { data: PredictionData }) {
  const { rank, live, personal } = data;
  if (!data.user) return null;
  return (
    <section className="panel" aria-label="Personal rank">
      <div className="panel-heading">
        <Medal size={20} className="text-green-400" aria-hidden="true" />
        <h2>My rank</h2>
        {rank && <strong className="ml-auto text-green-300">{rank.rank ? `#${rank.rank}` : "Unranked"}</strong>}
      </div>
      {!live && <p className="px-4 pb-3 text-xs text-amber-200">Rank may be out of date.</p>}
      {personal.isError && live && <div className="flex items-center justify-between gap-2 px-4 pb-4 text-sm text-amber-200">
        <p role="alert">Rank unavailable.</p><RetryButton onRetry={personal.refetch} />
      </div>}
      {!rank && personal.isFetching && <LoadingSkeleton kind="players" />}
      {rank && (
        <dl className="grid grid-cols-3 gap-x-2 gap-y-4 border-t border-line px-4 py-4 sm:grid-cols-6 sm:px-5">
          {[
            ["Points", rank.totalPoints], ["Accuracy", `${rank.accuracy}%`], ["Exact", rank.correctPredictions],
            ["Adjacent", rank.adjacentPredictions], ["Incorrect", rank.incorrectPredictions], ["Pending", rank.pendingPredictions],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="mt-1 text-lg font-bold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
