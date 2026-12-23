import { useState } from "react";
import { ArrowRight, Trophy } from "lucide-react";
import type { PredictionData } from "../../features/predictions/usePredictions";
import { EmptyState } from "../common/EmptyState";
import { RetryButton } from "../common/ErrorState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { LeaderboardRow } from "./LeaderboardRow";

interface Props {
  data: PredictionData;
  onExpand?: () => void;
}

export function Leaderboard({ data, onExpand }: Props) {
  const [limit, setLimit] = useState(20);
  const { user, standings, live, full, top } = data;
  // While the new full list loads, apply the live leaders without dropping
  // lower positions or duplicating a fan who moved into the top 20.
  let entries = top;
  if (!onExpand && full && top && top !== full) {
    const leaders = new Set(top.map((row) => row.userId));
    entries = [...top, ...full.filter((row) => row.rank > top.length && !leaders.has(row.userId))];
  }
  const visible = entries?.slice(0, onExpand ? 5 : limit);
  return (
    <section className="panel overflow-hidden" aria-label={onExpand ? "Top five" : "Full leaderboard"}>
      <div className="panel-heading">
        <Trophy size={19} className="text-amber-300" aria-hidden="true" />
        <h2>Leaderboard</h2>
        {onExpand ? (
          <button type="button" className="ml-auto flex min-h-11 items-center gap-1 text-xs font-semibold text-green-300"
            onClick={onExpand}>View all <ArrowRight size={14} aria-hidden="true" /></button>
        ) : <span className="panel-meta">{standings.isFetching ? "Updating…" : full && `${full.length} ranked`}</span>}
      </div>
      {!live && <p role="status" className="px-4 pb-3 text-xs text-amber-200">Standings may be out of date.</p>}
      {standings.isError && live && (
        <div className="flex items-center justify-between gap-2 px-4 pb-4 text-sm text-amber-200">
          <p role="alert">Couldn’t refresh standings.</p><RetryButton onRetry={standings.refetch} />
        </div>
      )}
      {!entries && standings.isFetching && <LoadingSkeleton kind="players" />}
      {entries?.length === 0 && <EmptyState>Rankings appear after the first prediction is scored.</EmptyState>}
      {!!visible?.length && <>
        <div className="standing-row bg-elevated/75 py-2 text-[10px] font-semibold text-muted uppercase sm:text-[11px]">
          <span className="text-center" aria-label="Rank">#</span><span className="text-left">Fan</span>
          <span>Exact</span><span>Accuracy</span><span>Pts</span>
        </div>
        <ol aria-label="Ranked fans">
          {visible.map((entry) => <LeaderboardRow key={entry.userId} entry={entry} mine={entry.userId === user?.id} />)}
        </ol>
      </>}
      {!onExpand && full && full.length > limit && (
        <button type="button" className="min-h-12 w-full border-t border-line text-sm font-semibold text-green-300 hover:bg-elevated"
          onClick={() => setLimit((n) => n + 20)}>Show more</button>
      )}
    </section>
  );
}
