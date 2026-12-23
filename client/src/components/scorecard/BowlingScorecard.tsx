import type { Scorecard } from "../../services/contracts";

type Bowler = Scorecard["innings"][number]["bowling"][number];
interface Props { bowling: Bowler[]; activeBowlerId: string | null }

export function BowlingScorecard({ bowling, activeBowlerId }: Props) {
  return (
    <section aria-labelledby="scorecard-bowling-heading" className="min-w-0">
      <div className="panel-heading px-0 sm:px-0"><h3 id="scorecard-bowling-heading" className="text-base font-bold">Bowling</h3></div>
      {!bowling.length ? <p className="py-5 text-sm text-muted">No bowling figures available for this innings.</p> :
        <div className="min-w-0 overflow-x-auto">
          <table className="stats scorecard-stats">
            <caption className="sr-only">Bowling figures</caption>
            <thead><tr><th scope="col">Bowler</th><th scope="col" aria-label="Overs">O</th><th scope="col" aria-label="Runs conceded">R</th><th scope="col" aria-label="Wickets">W</th><th scope="col" aria-label="Economy">Econ</th></tr></thead>
            <tbody>{bowling.map((row) => {
              const active = row.playerId === activeBowlerId;
              return <tr key={row.playerId} className={active ? "bg-green-400/6" : ""}>
                <th scope="row" className="max-w-0!"><span className="block truncate" title={row.name}>{active && <span aria-hidden="true" className="mr-1 text-green-400">●</span>}{row.name}
                  {active && <span className="sr-only"> current bowler</span>}</span></th>
                <td>{row.overs}</td><td>{row.runsConceded}</td><td>{row.wickets}</td><td>{row.economyRate.toFixed(2)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
    </section>
  );
}
