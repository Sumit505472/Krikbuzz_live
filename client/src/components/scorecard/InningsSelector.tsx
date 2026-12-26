import type { Scorecard } from "../../services/contracts";

interface Props {
  innings: Pick<Scorecard["innings"][number], "inningsNumber" | "battingTeam">[];
  selected: number;
  onChange: (inningsNumber: number) => void;
}

export function InningsSelector({ innings, selected, onChange }: Props) {
  if (!innings.length) return null;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Select innings">
      {innings.map((entry) => (
        <button key={entry.inningsNumber} type="button" aria-pressed={selected === entry.inningsNumber}
          onClick={() => onChange(entry.inningsNumber)}
          className="min-h-11 rounded-xl border border-line px-3.5 text-sm font-semibold text-muted transition hover:border-slate-500 hover:text-white aria-pressed:border-green-400/50 aria-pressed:bg-green-400/10 aria-pressed:text-green-200">
          {entry.inningsNumber === 1 ? "1st" : "2nd"} innings <span className="ml-1 text-xs opacity-80">{entry.battingTeam.abbreviation}</span>
        </button>
      ))}
    </div>
  );
}
