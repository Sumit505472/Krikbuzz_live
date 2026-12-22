import { useEffect } from "react";
import { LoaderCircle, Radio, RefreshCw } from "lucide-react";
import { useAppDispatch, useAppSelector } from "./app/hooks";
import { selectLastSix, selectMatch } from "./features/match/matchSelectors";
import { connectToMatch, disconnectFromMatch, reconnectToMatch } from "./middleware/websocketMiddleware";
import type { Ball } from "./services/contracts";

const extraLabels = { WIDE: "Wd", NO_BALL: "Nb", BYE: "B", LEG_BYE: "Lb", PENALTY: "P" };

function Delivery({ ball }: { ball: Ball }) {
  const extra = ball.extraType && extraLabels[ball.extraType];
  const label = ball.isWicket ? "W" : extra ? `${ball.totalRuns > 1 ? ball.totalRuns : ""}${extra}` : ball.totalRuns;
  const color = ball.isWicket ? "bg-rose-600 text-white" :
    extra ? "bg-amber-100 text-amber-900" :
    ball.batterRuns >= 4 ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-800";

  return (
    <li className={`grid size-9 place-items-center rounded-full text-sm font-bold sm:size-11 ${color}`}
      aria-label={`Ball ${ball.seq}, ${ball.isWicket ? "wicket" : ball.totalRuns + " runs"} ${ball.extraType ?? ""}`}>
      {label}
    </li>
  );
}

export default function App() {
  const dispatch = useAppDispatch();
  const { match, innings, score, battingTeam, lastProcessedSeq, initialization, chaseTarget } =
    useAppSelector(selectMatch);
  const deliveries = useAppSelector(selectLastSix);
  const { status, error, attempts } = useAppSelector((state) => state.connection);
  const busy = status === "CONNECTING" || status === "RECONNECTING" || status === "SYNCING";

  useEffect(() => {
    dispatch(connectToMatch("demo"));
    return () => { dispatch(disconnectFromMatch()); };
  }, [dispatch]);

  return (
    <main className="min-h-screen bg-[#f0f5f2] px-4 py-10 text-slate-950 sm:py-20">
      <div className="mx-auto max-w-2xl">
        <header className="mb-6 flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight sm:text-xl">
            <Radio aria-hidden="true" className="size-6 text-emerald-700" /> Krikbuzz Live
          </h1>
          <div role="status" className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-700">
            {busy ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> :
              <span className={`size-2 rounded-full ${status === "LIVE" ? "bg-emerald-600" : "bg-amber-600"}`} />}
            {status}{status === "RECONNECTING" && ` · ${attempts}`}
          </div>
        </header>

        <section aria-label="Match scoreboard" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
          <div className="bg-[#073e34] p-5 text-white sm:p-8">
            {match ? (
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {match.teamA.name} <span className="font-normal text-emerald-200">vs</span> {match.teamB.name}
              </h2>
            ) : <h2 className="text-xl font-semibold">{busy ? "Loading match…" : "Waiting for match data"}</h2>}

            {score && (
              <div aria-live="polite" aria-atomic="true" className="mt-6 border-t border-white/20 pt-5">
                <p className="text-sm font-medium text-emerald-100">
                  Innings {innings}{battingTeam && ` · ${battingTeam.name} batting`}
                  {chaseTarget !== null && ` · Target ${chaseTarget}`}
                </p>
                <dl className="mt-3 flex flex-wrap items-end gap-x-7 gap-y-3 tabular-nums sm:gap-x-12">
                  <div>
                    <dt className="sr-only">Runs and wickets</dt>
                    <dd className="text-5xl font-bold tracking-tight sm:text-6xl">{score.totalRuns}/{score.wickets}</dd>
                  </div>
                  <div><dt className="text-sm text-emerald-100">Overs</dt><dd className="text-xl font-semibold sm:text-2xl">{score.overs}</dd></div>
                  <div><dt className="text-sm text-emerald-100">Run rate</dt><dd className="text-xl font-semibold sm:text-2xl">{score.runRate.toFixed(2)}</dd></div>
                </dl>
              </div>
            )}
            {match && !score && <p className="mt-4">Waiting for the first innings.</p>}
            {initialization === "cached" && <p className="mt-3 text-sm text-amber-200">Showing saved score</p>}
          </div>

          <div className="p-5 sm:p-8">
            <h3 className="mb-3 text-sm font-semibold">Last six deliveries</h3>
            {deliveries.length ? (
              <ol className="flex flex-wrap gap-2" aria-label="Latest deliveries, oldest first">
                {deliveries.map((ball) => <Delivery key={ball.seq} ball={ball} />)}
              </ol>
            ) : <p className="text-sm text-slate-600">{busy ? "Loading deliveries…" : "No recent deliveries"}</p>}
            {error && <p role="alert" className="mt-5 text-sm text-amber-900">{error}</p>}
            <footer className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4 text-sm">
              <span className="text-slate-600">Last sequence <strong className="text-slate-950">{match ? lastProcessedSeq : "—"}</strong></span>
              <button type="button" onClick={() => dispatch(reconnectToMatch())}
                disabled={status === "OFFLINE" || status === "CONNECTING"}
                className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-50">
                <RefreshCw aria-hidden="true" className="size-4" />{error || !score ? "Retry" : "Reconnect"}
              </button>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
