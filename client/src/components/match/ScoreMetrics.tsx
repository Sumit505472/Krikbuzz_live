import { useAppSelector } from "../../app/hooks";
import { selectMatch } from "../../features/match/matchSelectors";

export function ScoreMetrics({ remaining, needed }: { remaining: number | null; needed: number | null }) {
  const { score, innings, match, chaseTarget, requiredRunRate } = useAppSelector(selectMatch);
  if (!score || !match) return null;
  // Ball events carry the updated score before the chase details refresh.
  const rate = requiredRunRate ?? (needed !== null && remaining ? (needed * 6) / remaining : null);
  const metrics = [
    ["Run rate", score.runRate.toFixed(2)],
    ["Balls left", remaining],
    ...(innings === 2 ? [
      ["Target", chaseTarget],
      ["Req. rate", rate?.toFixed(2)],
    ] : [
      ["Projected (est.)", score.legalBalls ? Math.round(score.runRate * match.oversPerInnings) : null],
    ]),
  ];
  return (
    <dl className="score-metrics mt-5 flex items-start divide-x divide-slate-600/60">
      {metrics.map(([label, value]) => (
        <div className="px-3 first:pl-0 last:pr-0 sm:px-6" key={label}>
          <dt className="text-[11px] font-medium text-slate-300 sm:text-[13px]">{label === "Projected (est.)" ? <>Projected<span className="sr-only"> (est.)</span></> : label}</dt>
          <dd className="mt-0.5 text-lg font-semibold tracking-tight sm:text-[22px]">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
