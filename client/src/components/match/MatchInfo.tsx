import { Info } from "lucide-react";
import { selectMatch } from "../../features/match/matchSelectors";
import { formatName, inningsName } from "../../features/match/matchDisplay";
import { useAppSelector } from "../../app/hooks";
import type { LiveScorecard } from "../../features/match/useLiveScorecard";

export function MatchInfo({ card }: { card: LiveScorecard }) {
  const { match, innings, battingTeam, bowlingTeam, chaseTarget } = useAppSelector(selectMatch);
  if (!match) return null;
  const rows = [
    ["Teams", `${match.teamA.name} (${match.teamA.abbreviation}) vs ${match.teamB.name} (${match.teamB.abbreviation})`],
    ["Format", formatName(match.oversPerInnings)],
    ["Overs per innings", match.oversPerInnings],
    ["Innings", innings && inningsName(innings)],
    ["Batting", battingTeam?.name],
    ["Bowling", bowlingTeam?.name],
    ["Target", chaseTarget],
    ["Extras", card.current?.summary.extras.total],
  ];
  return (
    <section className="panel">
      <div className="panel-heading"><Info size={19} aria-hidden="true" className="text-primary" /><h2>Match info</h2></div>
      <dl>
        {rows.map(([label, value]) => value != null && (
          <div className="flex justify-between gap-5 border-t border-line px-4 py-4 text-sm sm:px-5" key={label}>
            <dt className="shrink-0 text-muted">{label}</dt>
            <dd className="text-right font-semibold wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
