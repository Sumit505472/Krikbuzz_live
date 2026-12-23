import { useAppSelector } from "../../app/hooks";
import type { InningsCard } from "../../features/match/matchDisplay";
import { selectMatch } from "../../features/match/matchSelectors";
import type { Player } from "../../services/contracts";
import { EmptyState } from "../common/EmptyState";
import { LoadingSkeleton } from "../common/LoadingSkeleton";
import { BatIcon } from "./MatchHeader";

interface Props {
  card?: InningsCard;
  loading: boolean;
}

export function BattingTable({ card, loading }: Props) {
  const { striker, nonStriker, battingTeam, recentDeliveries } = useAppSelector(selectMatch);
  const dismissed = recentDeliveries.at(-1)?.dismissedPlayer?.id;
  const players: Player[] = [striker, nonStriker].filter((player) => player !== null);
  // A snapshot can be in flight between a strike change and the next ball.
  if (!players.length && card) {
    for (const row of card.batting) {
      if (row.dismissalStatus === "not_out" && row.playerId !== dismissed) {
        players.push({ id: row.playerId, name: row.name });
      }
    }
  }
  return (
    <section className="panel" aria-label="Current batters">
      <div className="panel-heading">
        <span className="text-primary"><BatIcon size={21} /></span>
        <h2>Batting</h2>
        <span className="panel-meta">{battingTeam?.abbreviation}</span>
      </div>
      {loading ? <LoadingSkeleton kind="players" /> : !players.length ? (
        <EmptyState>Waiting for the next batter</EmptyState>
      ) : (
        <table className="stats">
          <caption className="sr-only">Current batters and strike rates</caption>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col" aria-label="Runs">R</th>
              <th scope="col" aria-label="Balls faced">B</th>
              <th scope="col">4s</th>
              <th scope="col">6s</th>
              <th scope="col" aria-label="Strike rate">SR</th>
            </tr>
          </thead>
          <tbody>
            {players.map((player) => {
              const row = card?.batting.find((item) => item.playerId === player.id);
              return (
                <tr key={player.id}>
                  <th scope="row">
                    {player.name}
                    {striker?.id === player.id && (
                      <span className="ml-1 inline-block align-middle text-green-400">
                        <span className="sr-only"> on strike</span><BatIcon size={15} />
                      </span>
                    )}
                  </th>
                  <td>{row?.runs ?? "—"}</td>
                  <td>{row?.ballsFaced ?? "—"}</td>
                  <td>{row?.fours ?? "—"}</td>
                  <td>{row?.sixes ?? "—"}</td>
                  <td>{row?.strikeRate.toFixed(1) ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
