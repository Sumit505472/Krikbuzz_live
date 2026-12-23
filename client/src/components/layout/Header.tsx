import { useAppSelector } from "../../app/hooks";
import { selectMatch } from "../../features/match/matchSelectors";
import { ConnectionIndicator } from "../common/ConnectionIndicator";

export function Header({ compact }: { compact: boolean }) {
  const { score, battingTeam, innings } = useAppSelector(selectMatch);
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-[#0c1321]">
      <div className="shell flex h-15 items-center justify-between gap-2 sm:h-18">
        <div className="flex items-center gap-2">
          <img src="/krikbuzz.svg" alt="" className="w-9 sm:w-11" />
          <span className="text-[20px] font-extrabold tracking-[-.045em] italic sm:text-[25px]">
            Krikbuzz <span className="text-primary">Live</span>
          </span>
        </div>
        <ConnectionIndicator />
      </div>
      {compact && score && (
        <div className="absolute inset-x-0 top-full border-y border-line bg-panel shadow-md lg:hidden">
          <div className="shell flex h-11 items-center gap-3 text-sm">
            <span className="truncate text-muted">{battingTeam?.abbreviation ?? `Innings ${innings}`}</span>
            <strong className="text-lg">{score.totalRuns}/{score.wickets}</strong>
            <span>{score.overs} ov</span>
            <span className="ml-auto whitespace-nowrap text-muted">CRR {score.runRate.toFixed(2)}</span>
          </div>
        </div>
      )}
    </header>
  );
}
