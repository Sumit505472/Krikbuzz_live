import { Fragment, useMemo, useState } from "react";
import { ChevronDown, MessageSquareText } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { prependCommentary } from "../../features/match/matchSlice";
import { matchApi } from "../../services/matchApi";
import { isBall } from "../../services/validation";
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
  const dispatch = useAppDispatch();
  const history = useAppSelector((state) => state.match.recentDeliveries);
  const hasMore = useAppSelector((state) => state.match.moreCommentary);
  const live = useAppSelector((state) => state.connection.status === "LIVE");
  const saved = useAppSelector((state) => state.match.initialization === "cached");
  const [fetchPage, { isFetching }] = matchApi.endpoints.getCommentary.useLazyQuery();
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(expanded ? 30 : 8);
  const summaries = useMemo(() => completedOvers(history), [history]);
  const [order, setOrder] = useState("newest");
  const visible = order === "newest" ? history.slice(-limit).reverse() : history.slice(0, limit);
  const first = history[0];
  const canPage = live && first && (hasMore ??
    (first.innings !== 1 || first.over !== 1 || first.deliveryNumber !== 1));

  async function showMore() {
    if (history.length > limit) return setLimit(count => count + 20);
    if (!canPage || isFetching) return;
    const { matchId, matchRunId: runId, seq: before } = first;
    setFailed(false);
    try {
      const page = await fetchPage({ matchId, runId, before }).unwrap();
      if (typeof page.hasMore !== "boolean" || !Array.isArray(page.balls) || page.balls.length > 20 ||
          (page.hasMore && !page.balls.length) || !page.balls.every((ball, i) =>
            isBall(ball, matchId) && ball.matchRunId === runId && ball.seq === before - page.balls.length + i)) {
        throw new Error("Invalid commentary page");
      }
      dispatch(prependCommentary({ runId, before, balls: page.balls, hasMore: page.hasMore }));
      setLimit(count => count + 20);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section className="panel overflow-hidden" aria-label="Ball-by-ball commentary">
      <div className="panel-heading">
        <MessageSquareText aria-hidden="true" className="text-primary" size={19} />
        <h2>{expanded ? "Commentary" : "Ball-by-ball"}</h2>
        <select aria-label="Delivery order" className="panel-meta rounded-lg border border-line bg-elevated px-2 py-2 text-slate-200"
          value={order} onChange={e => setOrder(e.target.value)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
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
                {summary && order === "newest" && <OverSummary last={ball} {...summary} />}
                <CommentaryItem ball={ball} />
                {summary && order === "oldest" && <OverSummary last={ball} {...summary} />}
              </Fragment>
            );
          })}
        </ol>
      )}
      {failed && <p className="p-3 text-center text-sm text-amber-200" role="alert">Unable to load earlier commentary.</p>}
      {(history.length > limit || canPage) && (
        <button type="button" className="flex min-h-13 w-full items-center justify-center gap-1 border-t border-line text-sm font-semibold text-green-400 transition-colors hover:bg-elevated"
          disabled={isFetching} onClick={() => void showMore()}>
          {isFetching ? "Loading…" : failed ? "Retry" : "Show more"} <ChevronDown size={17} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
