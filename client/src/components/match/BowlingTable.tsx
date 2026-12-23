import { useAppSelector } from "../../app/hooks";
import type { InningsCard } from "../../features/match/matchDisplay";
import { selectMatch } from "../../features/match/matchSelectors";
import { EmptyState } from "../common/EmptyState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";

export function BowlingTable({ card, loading }: { card?: InningsCard; loading: boolean }) {
  const { currentBowler, bowlingTeam } = useAppSelector(selectMatch);
  const row = card?.bowling.find((item) => item.playerId === currentBowler?.id);
  return (
    <section className="panel" aria-label="Current bowler">
      <div className="panel-heading">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" className="text-primary">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M6 4q11 4 14 14M4 7q9 3 13 13" strokeDasharray="3 1" />
        </svg>
        <h2>Bowling</h2>
        <span className="panel-meta">{bowlingTeam?.abbreviation}</span>
      </div>
      {loading ? <LoadingSkeleton kind="players" /> : !currentBowler ? (
        <EmptyState>Waiting for the next bowler</EmptyState>
      ) : (
        <table className="stats">
          <caption className="sr-only">Current bowler figures</caption>
          <thead>
            <tr>
              <th scope="col">Bowler</th>
              <th scope="col" aria-label="Overs">O</th>
              <th scope="col" aria-label="Runs conceded">R</th>
              <th scope="col" aria-label="Wickets">W</th>
              <th scope="col" aria-label="Economy rate">Econ</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{currentBowler.name}</th>
              <td>{row?.overs ?? "—"}</td>
              <td>{row?.runsConceded ?? "—"}</td>
              <td>{row?.wickets ?? "—"}</td>
              <td>{row && row.legalBalls ? row.economyRate.toFixed(2) : "—"}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
