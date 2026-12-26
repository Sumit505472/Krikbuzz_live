import { memo, useState, type ReactNode } from "react";
import { Activity, ChartColumn, ChartNoAxesCombined, Flag, Gauge, Layers, Users } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import { runsLabel } from "../../features/match/matchDisplay";
import { useLiveAnalytics } from "../../features/match/useLiveAnalytics";
import type { MatchAnalytics } from "../../services/contracts";
import { EmptyState } from "../common/EmptyState";
import { RetryButton } from "../common/ErrorState";
import { InningsSelector } from "../scorecard/InningsSelector";
import { AnalyticsChart } from "./AnalyticsChart";

const blue = "#73bcff";
const orange = "#ffb86b";
const green = "#4ade80";
const purple = "#c4b5fd";
const rate = (n: number | null) => n === null ? "—" : n.toFixed(2);

function Panel({ icon, title, meta, children }: {
  icon: ReactNode; title: string; meta?: string; children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <span className="text-primary" aria-hidden="true">{icon}</span><h2>{title}</h2>
        {meta && <span className="panel-meta">{meta}</span>}
      </div>
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">{children}</div>
    </section>
  );
}

const Charts = memo(function Charts({ data, teamAId }: { data: MatchAnalytics; teamAId: string }) {
  const { probability, probabilityHistory, innings } = data;
  const [first, chase] = innings;
  const teams = innings.map(({ battingTeam }) => ({
    name: battingTeam.abbreviation, color: battingTeam.id === teamAId ? blue : orange,
  }));
  const longest = Math.max(...innings.map((item) => item.overs.length));
  const labels = Array.from({ length: longest }, (_, i) => {
    const partial = innings.flatMap((item) => {
      const over = item.overs[i];
      return over && over.legalBalls < 6 ? [`${item.battingTeam.abbreviation} ${over.legalBalls}/6 balls`] : [];
    });
    return [`Over ${i + 1}`, ...partial].join(" · ");
  });
  const last = chase?.overs.at(-1);
  const result = probability?.kind === "tie" ? "Match tied" : probability?.kind === "win" ?
    `${probability.chasing ? chase.battingTeam.name : first.battingTeam.name} won` : null;
  return (
    <>
      <Panel icon={<Activity size={19} />} title="Win probability" meta={result ? "Final result" : "Chase"}>
        {probability && chase ? <>
          {result && <p className="mb-3 text-sm font-bold text-green-300">{result}</p>}
          {probability.kind !== "tie" && <>
            <div className="flex justify-between gap-2 font-bold" aria-live="polite">
              {teams.map((team, i) => (
                <span key={team.name} style={{ color: team.color }} className="flex items-baseline gap-2 text-sm">
                  {team.name} <strong className="text-2xl tracking-tight sm:text-3xl">{i ? probability.chasing : probability.defending}%</strong>
                </span>
              ))}
            </div>
            <div className="mt-2 mb-3 flex h-2.5 overflow-hidden rounded-full" aria-hidden="true">
              <div style={{ width: `${probability.defending}%`, backgroundColor: teams[0].color }} />
              <div className="flex-1" style={{ backgroundColor: teams[1].color }} />
            </div>
          </>}
          <p className="mb-5 text-xs leading-5 text-muted">
            Heuristic estimate based on chase pace, recent scoring and wickets in hand. No statistical calibration.
            {probability.kind === "tie" && " The chart ends at an even split to mark the tie."}
          </p>
        </> : <EmptyState>{data.status === "abandoned" ? "Match abandoned. No result." :
          data.status === "completed" ? "Insufficient chase data." : "Estimates begin with the first delivery of the chase."}</EmptyState>}
        {chase && <AnalyticsChart mode="probability" title="Win probability by chase delivery"
          labels={probabilityHistory.map((p, i) => `#${i + 1} · ${p.overs} ov · ${p.runs}/${p.wickets}`)}
          series={teams.map((team, i) => ({
            ...team, values: probabilityHistory.map((p) => i ? p.chasing : p.defending),
          }))} />}
      </Panel>
      <Panel icon={<ChartColumn size={19} />} title="Manhattan" meta="Runs per over">
        <AnalyticsChart mode="bars" title="Runs and wickets per over" labels={labels}
          series={innings.map((item, i) => ({
            ...teams[i], values: item.overs.map((o) => o.runs), wickets: item.overs.map((o) => o.wickets),
          }))} />
      </Panel>
      <Panel icon={<ChartNoAxesCombined size={19} />} title="Worm" meta="Cumulative runs">
        <AnalyticsChart mode="runs" title="Cumulative runs by over" labels={labels}
          series={innings.map((item, i) => ({ ...teams[i], values: item.overs.map((o) => o.cumulativeRuns) }))} />
      </Panel>
      <Panel icon={<Gauge size={19} />} title="Run rate" meta={chase ? `${teams[1].name} chase` : "Chase"}>
        {last ? <>
          <div className="mb-4 flex gap-6 text-sm">
            <p>Current <strong className="ml-1 text-lg text-green-400">{rate(last.runRate)}</strong></p>
            <p>Required <strong className="ml-1 text-lg text-violet-300">{rate(last.requiredRunRate)}</strong></p>
          </div>
          <AnalyticsChart mode="rate" title="Chase run rates by over"
            labels={chase.overs.map((o) => `Over ${o.over} · ${o.legalBalls}/6 balls`)}
            series={[
              { name: "Current", color: green, values: chase.overs.map((o) => o.runRate) },
              { name: "Required", color: purple, values: chase.overs.map((o) => o.requiredRunRate) },
            ]} />
        </> : <EmptyState>Rate comparison starts in the second innings.</EmptyState>}
      </Panel>
    </>
  );
});

function InningsAnalysis({ data }: { data: MatchAnalytics }) {
  const [selected, setSelected] = useState<number>();
  const innings = data.innings.filter((item) => item.overs.length);
  const current = innings.find((item) => item.inningsNumber === selected) ?? innings[innings.length - 1];
  return (
    <>
      <Panel icon={<Layers size={19} />} title="Match phases" meta={current.battingTeam.abbreviation}>
        <InningsSelector innings={innings} selected={current.inningsNumber} onChange={setSelected} />
        <table className="stats mt-4" aria-label={`Phase analysis for ${current.battingTeam.name}`}>
          <thead><tr><th>Phase</th><th>Runs</th><th>Wkts</th><th>Rate</th></tr></thead>
          <tbody>{current.phases.map((p) => {
            const played = current.overs.length >= p.fromOver;
            return <tr key={p.name}>
              <th scope="row">{p.name}<span className="block text-xs font-normal text-muted">
                {p.fromOver === p.toOver ? `Over ${p.fromOver}` : `Overs ${p.fromOver}–${p.toOver}`}
              </span></th>
              <td>{played ? p.runs : "—"}</td><td>{played ? p.wickets : "—"}</td><td>{rate(p.runRate)}</td>
            </tr>;
          })}</tbody>
        </table>
      </Panel>
      <Panel icon={<Users size={19} />} title="Partnerships" meta={current.battingTeam.abbreviation}>
        <ol className="grid gap-2.5 sm:grid-cols-2">
          {current.partnerships.map((p, i) => (
            <li key={i} className="rounded-xl border border-line bg-elevated/60 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <strong className="text-base">{runsLabel(p.runs)}</strong>
                <span className="text-xs text-slate-300">{p.legalBalls} legal {p.legalBalls === 1 ? "ball" : "balls"} · RR {rate(p.runRate)}</span>
              </div>
              <p className="mt-1.5 text-sm font-medium wrap-anywhere">{p.batters.join(" & ")}</p>
            </li>
          ))}
        </ol>
      </Panel>
    </>
  );
}

const Timeline = memo(function Timeline({ data }: { data: MatchAnalytics }) {
  return <Panel icon={<Flag size={18} />} title="Key events" meta="Latest first">
    {!data.keyEvents.length ? <EmptyState>No key events yet.</EmptyState> :
      <ol className="ml-1.5 space-y-4 border-l border-line">
        {[...data.keyEvents].reverse().map((item) => (
          <li key={`${item.type}-${item.seq}`} className="relative pl-5">
            <span className={`absolute top-1.5 -left-[5px] size-2.5 rounded-full ${item.type === "wicket" ? "bg-rose-400" : "bg-primary"}`} />
            <p className="text-xs text-muted">{data.innings[item.innings - 1].battingTeam.abbreviation} · Over {item.over} · Delivery {item.deliveryNumber}</p>
            <p className="mt-1 text-sm font-medium wrap-anywhere">{item.description}</p>
          </li>
        ))}
      </ol>}
  </Panel>;
});

export default function AnalyticsPanel() {
  const { data, retry, isError, offline, updating } = useLiveAnalytics();
  const match = useAppSelector((state) => state.match.match);
  return <div className="space-y-4 sm:space-y-5">
    {isError && <section className="panel flex items-center justify-between gap-2 p-4 text-sm text-amber-200">
      <p role="alert">{data ? "Could not refresh analytics. Showing previous figures." : "Could not load analytics."}</p>
      <RetryButton onRetry={retry} />
    </section>}
    {!data && !isError && <section className="panel p-5 text-sm text-muted" role="status">
      {offline ? "Reconnect to load analytics." : "Loading analytics…"}
    </section>}
    {data && match && (data.innings.some((item) => item.overs.length) ? <>
      <p className="text-xs text-muted" role="status">
        {offline ? "Offline · " : updating ? "Updating · " : ""}Through delivery #{data.asOfSequence} · Includes partial overs
      </p>
      <Charts data={data} teamAId={match.teamA.id} />
      <InningsAnalysis data={data} />
      <Timeline data={data} />
    </> : <section className="panel"><EmptyState>
      {data.status === "abandoned" ? "Match abandoned." : data.status === "completed" ?
        "Insufficient delivery data for this match." : "Analytics will appear after the first delivery."}
    </EmptyState></section>)}
  </div>;
}
