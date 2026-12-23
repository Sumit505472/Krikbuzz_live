import { Fragment, useMemo, useState } from "react";
import { ArrowDown, ChevronDown, MessageSquareText } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import { inningsName, overKey, overTotals } from "../../features/match/matchDisplay";
import type { Ball } from "../../services/contracts";
import { EmptyState } from "../common/EmptyState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { CommentaryItem } from "./CommentaryItem";
import { OverSummary } from "./OverSummary";

function completedOvers(history: Ball[]) {
  const groups = new Map<string, Ball[]>();
  for (const ball of history) {
    const key = overKey(ball);
    const group = groups.get(key) ?? [];
    group.push(ball);
    groups.set(key, group);
  }
  const summaries = new Map<number, { runs: number; wickets: number }>();
  for (const group of groups.values()) {
    const totals = overTotals(group);
    if (totals?.legal === 6) summaries.set(group[group.length - 1].seq, totals);
  }
  return summaries;
}

export function CommentaryFeed({ expanded, loading }: { expanded: boolean; loading: boolean }) {
  const history = useAppSelector((state) => state.match.recentDeliveries);
  const saved = useAppSelector((state) => state.match.initialization === "cached");
  const [limit, setLimit] = useState(expanded ? 30 : 8);
  const summaries = useMemo(() => completedOvers(history), [history]);
  const visible = history.slice(-limit).reverse();

  return (
    <section className="panel overflow-hidden" aria-label="Ball-by-ball commentary">
      <div className="panel-heading">
        <MessageSquareText aria-hidden="true" className="text-primary" size={19} />
        <h2>{expanded ? "Commentary" : "Ball-by-ball"}</h2>
        <span className="panel-meta flex items-center gap-1"><ArrowDown aria-hidden="true" size={14} />Newest first</span>
      </div>
      {loading ? <LoadingSkeleton kind="commentary" /> : !history.length ? (
        <EmptyState>
          {saved ? "Reconnect to load the delivery history." : "Commentary starts with the first delivery."}
        </EmptyState>
      ) : (
        <ol>
          {visible.map((ball, index) => {
            const summary = summaries.get(ball.seq);
            return (
              <Fragment key={ball.seq}>
                {index > 0 && visible[index - 1].innings !== ball.innings && (
                  <li className="border-t border-line bg-page p-3 text-center text-sm text-muted">{inningsName(ball.innings)}</li>
                )}
                {summary && <OverSummary last={ball} {...summary} />}
                <CommentaryItem ball={ball} />
              </Fragment>
            );
          })}
        </ol>
      )}
      {history.length > limit && (
        <button type="button" className="flex min-h-13 w-full items-center justify-center gap-1 border-t border-line text-sm font-semibold text-green-400 transition-colors hover:bg-elevated"
          onClick={() => setLimit((count) => count + 20)}>
          Show more <ChevronDown size={17} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
