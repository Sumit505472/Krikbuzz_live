import type { Wicket } from "../../features/match/scorecardStore";
import { useEffect, useRef, useState } from "react";
import type { Scorecard as ScorecardData } from "../../services/contracts";
import { EmptyState } from "../common/EmptyState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { RetryButton } from "../common/ErrorState";
import { BattingScorecard } from "./BattingScorecard";
import { BowlingScorecard } from "./BowlingScorecard";
import { InningsSelector } from "./InningsSelector";
import { InningsSummary } from "./InningsSummary";

interface Props {
  card?: ScorecardData;
  wickets?: Wicket[];
  activeInnings: number | null;
  activeBatters: string[];
  activeBowlerId: string | null;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

export function Scorecard({ card, wickets, activeInnings, activeBatters, activeBowlerId, loading, failed, onRetry }: Props) {
  const [selected, setSelected] = useState(activeInnings ?? 1);
  const lastActiveInnings = useRef(activeInnings);
  useEffect(() => {
    if (activeInnings !== null && activeInnings !== lastActiveInnings.current) setSelected(activeInnings);
    lastActiveInnings.current = activeInnings;
  }, [activeInnings]);

  const availableInnings = card?.innings ?? [];
  const current = availableInnings.find((item) => item.inningsNumber === selected) ??
    availableInnings.find((item) => item.inningsNumber === activeInnings) ?? availableInnings[0];
  const falls = wickets?.filter(w => w.innings === current?.inningsNumber);
  const isActive = current?.inningsNumber === activeInnings;

  return (
    <section className="panel min-w-0 p-4 sm:p-5" aria-label="Detailed scorecard">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight sm:text-xl">Scorecard</h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">Batting and bowling figures for each innings</p>
        </div>
        {card && <InningsSelector innings={availableInnings} selected={current?.inningsNumber ?? selected} onChange={setSelected} />}
      </div>
      {loading && !card ? <LoadingSkeleton kind="players" /> : failed && !card ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300/20 bg-red-950/20 px-4 py-3 text-sm text-red-100" role="alert">
          <span>Scorecard unavailable right now.</span><RetryButton onRetry={onRetry} />
        </div>
      ) : !card?.innings.length ? (
        <EmptyState>{card ? "No innings are available yet. The scorecard will appear when play begins." : "Scorecard figures are not available yet."}</EmptyState>
      ) : current ? (
        <div className="space-y-5">
          <InningsSummary summary={current.summary} battingTeam={current.battingTeam.name} />
          <BattingScorecard batting={current.batting} activeBatters={isActive ? activeBatters : []} />
          {!!falls?.length && <section aria-label="Fall of wickets">
            <h3 className="mb-2 font-bold">Fall of wickets</h3>
            <ol className="flex flex-wrap gap-2 text-xs text-slate-300">
              {falls.map(w => <li className="rounded-lg bg-elevated px-3 py-2" key={w.seq}>
                <strong className="text-white">{w.runs}/{w.number}</strong> · {w.name} ({w.overs} ov)
              </li>)}
            </ol>
          </section>}
          <div className="border-t border-line" />
          <BowlingScorecard bowling={current.bowling} activeBowlerId={isActive ? activeBowlerId : null} />
        </div>
      ) : <EmptyState>Detailed figures are not available for this innings.</EmptyState>}
    </section>
  );
}
