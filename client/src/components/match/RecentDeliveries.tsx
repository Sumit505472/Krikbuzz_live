import { useAppSelector } from "../../app/hooks";
import { selectLastSix } from "../../features/match/matchSelectors";
import { DeliveryBadge } from "./DeliveryBadge";

export function RecentDeliveries() {
  const balls = useAppSelector(selectLastSix);
  const saved = useAppSelector((state) => state.match.initialization === "cached");
  return (
    <div className="flex min-h-17 flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-4 py-4 sm:min-h-19 sm:px-7">
      <h2 className="text-xs font-medium text-slate-300 sm:text-sm">Recent balls</h2>
      {balls.length ? (
        <ol className="flex flex-wrap gap-2 sm:gap-3" aria-label="Recent deliveries, oldest first">
          {balls.map((ball, index) => (
            <li key={ball.seq}><DeliveryBadge ball={ball} latest={index === balls.length - 1} /></li>
          ))}
        </ol>
      ) : <span className="text-sm text-muted">{saved ? "Unavailable in saved score" : "Awaiting the first ball"}</span>}
    </div>
  );
}
