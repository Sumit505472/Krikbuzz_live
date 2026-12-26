import { memo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Bar, LinePath } from "@visx/shape";
import { wicketsLabel } from "../../features/match/matchDisplay";

export interface Series {
  name: string;
  color: string;
  values: Array<number | null>;
  wickets?: number[];
}

interface Props {
  title: string;
  series: Series[];
  mode: "probability" | "bars" | "runs" | "rate";
  labels: string[];
}

const width = 600;
const height = 168;
const grid = [0, 1, 2, 3, 4];

export const AnalyticsChart = memo(function AnalyticsChart({ title, series, mode, labels }: Props) {
  const [cursor, setCursor] = useState<number | null>(null);
  const count = labels.length;
  if (!count) return null;
  const bars = mode === "bars";
  const percent = mode === "probability";
  const top = Math.max(1, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const step = top > 80 ? 10 : top > 20 ? 5 : 1;
  const max = percent ? 100 : Math.ceil(top / (step * 4)) * step * 4;
  const x = (i: number) => bars ? (i + 0.5) * width / count : count === 1 ? width / 2 : i * width / (count - 1);
  const y = (value: number) => height * (1 - value / max);
  const barWidth = Math.min(26, width * 0.78 / count / series.length);
  // Compare both sides at the latest chase over, even while the first innings extends further.
  const latest = series.at(-1)?.values.length || count;
  const index = Math.min(cursor ?? latest - 1, count - 1);
  const ticks = [...new Set(grid.map((tick) => Math.round(tick * (count - 1) / 4)))];
  const display = (s: Series) => {
    const v = s.values[index];
    const wickets = s.wickets?.[index];
    const value = v == null ? "—" : mode === "rate" ? v.toFixed(2) : percent ? `${v}%` : String(v);
    return `${s.name} ${value}${wickets ? " · " + wicketsLabel(wickets) : ""}`;
  };
  const description = [labels[index], ...series.map(display)].join(", ");

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / box.width;
    const nearest = bars ? Math.floor(fraction * count) : Math.round(fraction * (count - 1));
    setCursor(Math.max(0, Math.min(count - 1, nearest)));
  }
  function navigate(event: KeyboardEvent) {
    switch (event.key) {
      case "Home": setCursor(0); break;
      case "End": setCursor(count - 1); break;
      case "ArrowDown":
      case "ArrowLeft": setCursor(Math.max(0, index - 1)); break;
      case "ArrowUp":
      case "ArrowRight": setCursor(Math.min(count - 1, index + 1)); break;
      case "Escape": setCursor(null); break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <figure aria-label={title}>
      <figcaption className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
        {series.map((s, n) => (
          <span key={s.name} className="inline-flex items-center gap-1.5 font-semibold">
            <span aria-hidden="true" style={{ borderColor: s.color }}
              className={bars ? "size-2.5 rounded-xs border-5" : `w-5 border-t-[3px] ${n ? "border-dashed" : ""}`} />
            {s.name}
          </span>
        ))}
        {bars && <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-rose-400" />Wicket</span>}
        <span className="ml-auto text-[11px] text-muted">{percent ? "Chase delivery" : "Over"}</span>
      </figcaption>
      <div className="relative mx-2 mt-2 mb-7 ml-9 h-36 touch-pan-y cursor-crosshair sm:h-44"
        role="slider" aria-label={`${title}. Use arrow keys to inspect values`} tabIndex={0}
        aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-valuetext={description}
        onKeyDown={navigate} onFocus={() => setCursor(index)} onBlur={() => setCursor(null)}
        onPointerDown={point} onPointerMove={point}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setCursor(null); }}>
        {grid.map((tick) => (
          <div key={tick} aria-hidden="true" style={{ bottom: `${tick * 25}%` }}
            className="pointer-events-none absolute w-full border-b border-line">
            <span className="absolute right-full mr-2 -translate-y-1/2 text-[11px] text-muted">
              {tick * max / 4}{percent && "%"}
            </span>
          </div>
        ))}
        {ticks.map((tick) => (
          <span key={tick} aria-hidden="true" style={{ left: `${100 * x(tick) / width}%` }}
            className="absolute top-full mt-1.5 -translate-x-1/2 text-[11px] text-muted">{tick + 1}</span>
        ))}
        <svg className="relative size-full overflow-visible" viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none" role="img" aria-label={title}>
          {series.map((s, n) => <g key={s.name}>
            {bars ? s.values.map((value, i) => {
              if (value === null) return null;
              const left = x(i) + (n - series.length / 2) * barWidth;
              return <g key={i}>
                <Bar x={left + 1} y={y(value)} width={Math.max(1, barWidth - 2)}
                  height={height - y(value)} rx={2} fill={s.color} />
                {!!s.wickets?.[i] && <circle cx={left + barWidth / 2} cy={y(value) - 6} r={4.5} fill="#fb7185">
                  <title>{`${s.name} over ${i + 1}, ${wicketsLabel(s.wickets[i])}`}</title>
                </circle>}
              </g>;
            }) : <>
              <LinePath data={s.values} x={(_, i) => x(i)} y={(v) => y(v ?? 0)} defined={(v) => v !== null}
                stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round"
                strokeDasharray={n ? "6 5" : undefined} vectorEffect="non-scaling-stroke" />
              {s.values.map((value, i) => value !== null && (i === index || i === s.values.length - 1 || count < 15) &&
                <circle key={i} cx={x(i)} cy={y(value)} r={i === index ? 4.5 : 3} fill={s.color} stroke="#111827" />)}
            </>}
          </g>)}
        </svg>
        {cursor !== null && <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-slate-300"
          style={{ left: `${100 * x(index) / width}%` }} />}
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-elevated px-3 py-2 text-xs"
        role={cursor !== null ? "tooltip" : undefined}>
        <span className="mr-auto text-slate-300">{labels[index]}</span>
        {series.map((s) => <strong key={s.name} style={{ color: s.color }}>{display(s)}</strong>)}
      </div>
    </figure>
  );
});
