import { useAppSelector } from "../../app/hooks";
import { formatName, inningsName } from "../../features/match/matchDisplay";
import { selectMatch } from "../../features/match/matchSelectors";
import type { Team } from "../../services/contracts";

export function BatIcon({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 16 9-9 3 1 1 3-9 9-4-4Zm12-8 6-6m-2 1 2 2" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

function Monogram({ team, blue }: { team: Team; blue: boolean }) {
  return (
    <span className={`team-shield ${blue ? "text-[#87caff]" : "text-[#ffc072]"}`}>
      <svg aria-hidden="true" viewBox="0 0 40 44" className="absolute inset-0 size-full">
        <path d="M20 1 38 6 36 25Q34 35 20 43 6 35 4 25L2 6Z"
          fill={blue ? "#163e89" : "#782f12"} stroke="currentColor" strokeWidth="1.6" />
        <path d="m6 9 14-4 14 4-1 5-13-4-13 4zm3 19 11 5 11-5q-3 5-11 10-8-5-11-10" fill="currentColor" opacity=".65" />
      </svg>
      <span className={`relative font-extrabold tracking-tight text-white italic ${team.abbreviation.length > 2 ? "text-[10px]" : "text-[12px] sm:text-[15px]"}`}>
        {team.abbreviation}
      </span>
    </span>
  );
}

export function MatchHeader({ finished }: { finished: boolean }) {
  const { match, innings, battingTeam, initialization } = useAppSelector(selectMatch);
  const status = useAppSelector((state) => state.connection.status);
  if (!match) return null;
  const live = status === "LIVE" && match.status === "live" && initialization === "ready" && !finished;
  const teams = battingTeam?.id === match.teamB.id ? [match.teamB, match.teamA] : [match.teamA, match.teamB];
  const label = finished ? "Result" : initialization === "cached" ? "Saved score" :
    status === "LIVE" ? match.status : status;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-slate-300 sm:gap-3 sm:text-[13px]">
        {live ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-bold tracking-wider text-green-400">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-green-400 motion-safe:animate-pulse" />LIVE
          </span>
        ) : <span className="rounded-full bg-line px-2.5 py-1 text-[11px] font-bold uppercase">{label}</span>}
        <span>{formatName(match.oversPerInnings)}</span>
        {innings && <><span aria-hidden="true" className="size-1 rounded-full bg-slate-500" />{inningsName(innings)}</>}
      </div>
      <h1 className="teams mt-5 flex items-center gap-2 sm:gap-4">
        {teams.map((team, index) => {
          const batting = battingTeam?.id === team.id && !finished;
          return (
            <span key={team.id} className={index === 1 ? "contents" : "flex min-w-0 items-center"}>
              {index === 1 && <span className="text-xs font-bold text-muted italic sm:text-sm">vs</span>}
              <span className={`flex min-w-0 items-center gap-2 sm:gap-3 ${index === 1 ? "text-slate-300" : "text-white"}`}>
                <span className="relative flex shrink-0">
                  <Monogram team={team} blue={team.id === match.teamA.id} />
                  {batting && (
                    <span className="absolute -right-1 -bottom-1 rounded-full bg-page p-0.5 text-green-400 sm:hidden">
                      <BatIcon size={13} />
                    </span>
                  )}
                </span>
                <span className="text-[13px] leading-tight font-bold tracking-tight wrap-anywhere sm:text-lg xl:text-xl">
                  {team.name}
                  {batting && <>
                    <span className="sr-only"> batting</span>
                    <span className="ml-1.5 hidden align-middle text-primary sm:inline-block"><BatIcon size={17} /></span>
                  </>}
                </span>
              </span>
            </span>
          );
        })}
      </h1>
    </>
  );
}
