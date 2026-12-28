import { useEffect, useRef } from "react";
import { useAppSelector } from "../../app/hooks";
import { matchProgress, runsLabel, type InningsCard } from "../../features/match/matchDisplay";
import { selectMatch } from "../../features/match/matchSelectors";
import { MatchHeader } from "./MatchHeader";
import { RecentDeliveries } from "./RecentDeliveries";
import { ScoreMetrics } from "./ScoreMetrics";

export function LiveScoreboard({ first }: { first?: InningsCard }) {
  const state = useAppSelector(selectMatch);
  const { match, score, battingTeam, innings } = state;
  const { remaining, needed, result } = matchProgress(state);
  const live = useAppSelector(store => store.connection.status === "LIVE");
  const board = useRef<HTMLElement>(null);
  const last = state.recentDeliveries.at(-1);
  const previous = useRef({ live, seq: state.lastProcessedSeq });
  useEffect(() => {
    const before = previous.current;
    previous.current = { live, seq: state.lastProcessedSeq };
    if (!live || !before.live || !last || last.seq !== state.liveSeq || last.seq !== before.seq + 1 ||
        Date.now() - Date.parse(last.timestamp) > 5000 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const color = last.isWicket ? "#ef4444" : last.batterRuns === 4 ? "#3182f6" : last.batterRuns === 6 ? "#a855f7" : "#b5c2d4";
    board.current?.querySelector(".hero-score")?.animate?.([{ color }, { color: "#f8fafc" }], 200);
    board.current?.querySelector("li:last-child")?.animate?.([{ transform: "scale(.82)" }, { transform: "scale(1)" }], 200);
  }, [last, live, state.lastProcessedSeq, state.liveSeq]);
  if (!match) return null;
  const finished = !!result || match.status === "completed";
  const chase = needed !== null && remaining !== null && battingTeam && !finished
    ? `${battingTeam.name} need ${runsLabel(needed)} from ${remaining} ball${remaining === 1 ? "" : "s"}`
    : null;
  return (
    <section ref={board} className="panel stadium overflow-hidden" aria-label="Match scoreboard">
      <div className="score-body px-4 py-5 sm:px-7 sm:py-6">
        <MatchHeader finished={finished} />
        {score ? (
          <>
            <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 sm:gap-x-4">
              <span aria-live="polite" aria-atomic="true" className="hero-score text-[40px] leading-none font-extrabold tracking-[-.05em] sm:text-[60px]">
                <span className="sr-only">{battingTeam?.name} score </span>
                {score.totalRuns}/{score.wickets}
              </span>
              <span className="text-sm font-medium text-slate-300 sm:text-lg">
                <strong className="text-lg font-semibold text-white sm:text-2xl">{score.overs}</strong> / {match.oversPerInnings} ov
              </span>
            </div>
            {!finished && <ScoreMetrics remaining={remaining} needed={needed} />}
            {innings === 2 && first && (
              <p className="mt-3 text-xs font-medium text-slate-300 sm:text-sm">
                {first.battingTeam.name} · {first.summary.totalRuns}/{first.summary.wickets} ({first.summary.overs} ov)
              </p>
            )}
            {(result || chase) && (
              <p className="mt-2 text-sm font-semibold text-green-300 sm:text-base">
                {result ?? chase}
              </p>
            )}
          </>
        ) : <p className="mt-6 text-slate-300">Waiting for the first innings.</p>}
      </div>
      <RecentDeliveries />
    </section>
  );
}
