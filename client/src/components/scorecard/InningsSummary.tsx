import type { Scorecard } from "../../services/contracts";

type Summary = Scorecard["innings"][number]["summary"];
export function InningsSummary({ summary, battingTeam }: { summary: Summary; battingTeam: string }) {
  return (
    <section aria-label="Innings total" className="rounded-xl border border-line bg-page/70 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="text-sm font-semibold text-slate-200">{battingTeam}</h3>
        <strong className="text-xl font-extrabold tracking-tight text-white">{summary.totalRuns}/{summary.wickets}</strong>
        <span className="text-sm text-muted">({summary.overs} overs)</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 sm:text-sm">
        <p className="text-muted">Run rate <strong className="ml-1 text-slate-200">{summary.runRate.toFixed(2)}</strong></p>
        <p className="text-muted">Extras <strong className="ml-1 text-slate-200">{summary.extras.total}</strong>
          <span className="ml-1 text-[11px]">(Wd {summary.extras.wides}, NB {summary.extras.noBalls})</span></p>
        {summary.target !== null && <p className="text-muted">Target <strong className="ml-1 text-slate-200">{summary.target}</strong></p>}
      </div>
    </section>
  );
}
