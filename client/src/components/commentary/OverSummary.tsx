import type { Ball } from "../../services/contracts";
import { runsLabel, wicketsLabel } from "../../features/match/matchDisplay";

export function OverSummary({ last, runs, wickets }: { last: Ball; runs: number; wickets: number }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-elevated px-4 py-3 text-xs sm:px-6 sm:text-sm">
      <strong className="font-semibold">End of over {last.over}</strong>
      <span className="text-slate-300">{runsLabel(runs)} · {wicketsLabel(wickets)}</span>
      <strong className="ml-auto">{last.score.totalRuns}/{last.score.wickets}</strong>
    </li>
  );
}
