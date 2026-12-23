import { CircleDot } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import { matchProgress, overTotals, runsLabel, wicketsLabel } from "../../features/match/matchDisplay";
import { selectCurrentOver, selectMatch } from "../../features/match/matchSelectors";
import { DeliveryBadge } from "./DeliveryBadge";

export function CurrentOver() {
  const { number, deliveries } = useAppSelector(selectCurrentOver);
  const state = useAppSelector(selectMatch);
  if (!state.score || !state.match || matchProgress(state).result ||
      state.match.status !== "live" || number > state.match.oversPerInnings) return null;
  const totals = overTotals(deliveries);
  const ballsLeft = 6 - (state.score.legalBalls % 6);
  const incomplete = deliveries.length > 0 ? !totals : ballsLeft !== 6;
  return (
    <section className="panel sm:max-lg:col-span-2" aria-label="Current over">
      <div className="panel-heading">
        <CircleDot className="text-primary" size={19} aria-hidden="true" />
        <h2>Current over</h2>
        <span className="panel-meta">Over {number}</span>
      </div>
      <div className="px-4 pt-1 pb-5 sm:px-5">
        <ol className="flex flex-wrap items-center gap-3" aria-label={`Over ${number} deliveries`}>
          {deliveries.map((ball) => (
            <li key={ball.seq}><DeliveryBadge ball={ball} latest={ball === deliveries.at(-1)} /></li>
          ))}
          {Array.from({ length: ballsLeft }, (_, i) => (
            <li key={`empty${i}`} aria-hidden="true" className="ball-badge border-dashed border-slate-600" />
          ))}
        </ol>
        <p className="mt-4 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          {incomplete ? "Partial over history" : <>
            <strong className="font-semibold text-white">{runsLabel(totals?.runs ?? 0)}</strong>
            <span aria-hidden="true">·</span>{wicketsLabel(totals?.wickets ?? 0)}
          </>}
          <span className="ml-auto">{ballsLeft} {ballsLeft === 1 ? "ball" : "balls"} left</span>
        </p>
      </div>
    </section>
  );
}
