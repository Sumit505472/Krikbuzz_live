import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useGetSummariesQuery } from "../../services/matchApi";

export function MatchSummaryPanel({ matchId, runId }: { matchId: string; runId: string | null }) {
  const [archive, setArchive] = useState(false);
  return <>
    <button type="button" className="mb-2 min-h-11 text-sm font-semibold text-green-400"
      onClick={() => setArchive(!archive)}>
      {archive ? "Back to current match" : "View previous matches"}
    </button>
    <Summaries matchId={matchId} runId={runId} archive={archive} />
  </>;
}

function Summaries({ matchId, runId, archive }: { matchId: string; runId: string | null; archive: boolean }) {
  const { currentData, isFetching, isError, refetch } = useGetSummariesQuery(
    { matchId, runId: archive ? undefined : runId ?? undefined },
    { skip: !archive && !runId, refetchOnMountOrArgChange: true },
  );
  const summaries = currentData?.summaries.filter(summary =>
    archive ? summary.matchRunId !== runId : !!runId && summary.matchRunId === runId);

  if (!currentData && isFetching) return <section className="panel p-5" role="status">Loading match insights...</section>;
  if (isError) return (
    <section className="panel p-5">
      <p role="alert" className="text-sm text-red-300">Unable to load summaries.</p>
      <button type="button" className="mt-3 min-h-11 rounded-md border border-line px-3 text-sm font-semibold" onClick={() => void refetch()}>Retry</button>
    </section>
  );

  if (!summaries?.length) return (
    <section className="panel p-5">
      <div className="flex items-center gap-2"><Sparkles className="text-primary" size={18} /><h2 className="font-bold">Match Summary</h2></div>
      <p className="mt-3 text-sm text-muted">{archive ? "No previous summaries." : "Summaries will appear when an innings completes."}</p>
    </section>
  );

  return (
    <div className="space-y-4" aria-label="Match summaries">
      {summaries.map((summary) => (
        <section key={summary.id} className="panel overflow-hidden">
          <div className="panel-heading">
            <Sparkles aria-hidden="true" className="text-primary" size={18} />
            <h2>{summary.runNumber && <span className="mr-2 text-sm text-muted">
              {summary.matchRunId === runId ? "Current" : "Previous"} run {summary.runNumber}
            </span>}{summary.type === "MATCH" ? "Match Summary" : summary.type === "INNINGS_1" ? "1st Innings Summary" : "2nd Innings Summary"}</h2>
            <span className="ml-auto rounded-full border border-line px-2 py-1 text-[10px] font-bold uppercase text-muted">
              {summary.status === "COMPLETED" ? summary.source : summary.status}
            </span>
          </div>
          {summary.status === "FAILED" ? (
            <p className="p-5 text-sm text-amber-200" role="alert">This summary could not be generated.</p>
          ) : summary.status === "PENDING" || summary.status === "PROCESSING" ? (
            <p className="p-5 text-sm text-muted" role="status">Generating verified match insights...</p>
          ) : (
            <div className="p-4 sm:p-5">
              {summary.headline && <h3 className="text-lg font-extrabold text-white">{summary.headline}</h3>}
              {summary.overview && <p className="mt-2 text-sm leading-6 text-slate-300">{summary.overview}</p>}
              {summary.keyHighlights.length > 0 && (
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {summary.keyHighlights.map((highlight) => (
                    <article key={`${highlight.title}-${highlight.description}`} className="rounded-lg border border-line bg-elevated p-3">
                      <h4 className="text-sm font-bold text-green-300">{highlight.title}</h4>
                      <p className="mt-1 text-xs leading-5 text-slate-300">{highlight.description}</p>
                    </article>
                  ))}
                </div>
              )}
              {summary.turningPoints.length > 0 && (
                <ol className="mt-4 space-y-2 border-l border-primary/40 pl-4">
                  {summary.turningPoints.map((point) => (
                    <li key={point.eventId} className="text-sm text-slate-300"><strong className="text-white">Turning point:</strong> {point.description}</li>
                  ))}
                </ol>
              )}
              {summary.conclusion && <p className="mt-4 border-t border-line pt-3 text-sm font-semibold text-slate-200">{summary.conclusion}</p>}
              <p className="mt-3 text-[11px] text-muted">As of sequence {summary.asOfSequence}{summary.model ? ` · ${summary.model}` : " · Deterministic fallback"}</p>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
