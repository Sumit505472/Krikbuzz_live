import type { Scorecard } from "../../services/contracts";

type Batter = Scorecard["innings"][number]["batting"][number];
interface Props { batting: Batter[]; activeBatters: string[] }

export function BattingScorecard({ batting, activeBatters }: Props) {
  return (
    <section aria-labelledby="scorecard-batting-heading" className="min-w-0">
      <div className="panel-heading px-0 sm:px-0"><h3 id="scorecard-batting-heading" className="text-base font-bold">Batting</h3></div>
      {!batting.length ? <p className="py-5 text-sm text-muted">No batting figures available for this innings.</p> :
        <div className="min-w-0 overflow-x-auto">
          <table className="stats scorecard-stats">
            <caption className="sr-only">Batting figures and dismissal status</caption>
            <thead><tr>
              <th scope="col">Batter</th><th scope="col" aria-label="Runs">R</th><th scope="col" aria-label="Balls faced">B</th>
              <th scope="col" className="scorecard-extra hidden sm:table-cell">4s</th><th scope="col" className="scorecard-extra hidden sm:table-cell">6s</th><th scope="col" aria-label="Strike rate">SR</th>
            </tr></thead>
            <tbody>{batting.map((row) => {
              const active = activeBatters.includes(row.playerId);
              const status = row.dismissalStatus === "out" ? "out" : row.dismissalStatus === "not_out" ? "not out" : "did not bat";
              return <tr key={row.playerId} className={active ? "bg-green-400/6" : ""}>
                <th scope="row" className="max-w-0!">
                  <span className="block truncate" title={row.name}>{active && <span aria-hidden="true" className="mr-1 text-green-400">●</span>}{row.name}
                    {active && <span className="sr-only"> current batter</span>}</span>
                  <span className={`mt-0.5 block truncate text-[11px] font-normal ${row.dismissalStatus === "out" ? "text-slate-400" : "text-muted"}`}>{status}</span>
                </th>
                <td>{row.runs}</td><td>{row.ballsFaced}</td><td className="scorecard-extra hidden sm:table-cell">{row.fours}</td><td className="scorecard-extra hidden sm:table-cell">{row.sixes}</td><td>{row.strikeRate.toFixed(1)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
    </section>
  );
}
