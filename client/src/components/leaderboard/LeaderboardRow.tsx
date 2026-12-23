import type { LeaderboardEntry } from "../../services/leaderboardApi";

const medals: Record<number, string> = {
  1: "bg-amber-400/15 text-amber-300 ring-amber-300/35",
  2: "bg-slate-300/15 text-slate-200 ring-slate-300/35",
  3: "bg-orange-400/15 text-orange-300 ring-orange-300/35",
};

export function LeaderboardRow({ entry, mine }: { entry: LeaderboardEntry; mine: boolean }) {
  const initials = entry.name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
  return (
    <li className={`standing-row border-t border-line py-3 text-xs sm:text-sm ${mine ? "bg-green-400/10" : ""}`}>
      <span aria-label={`Rank ${entry.rank}`} className="text-center font-bold">{entry.rank}</span>
      <div className="flex min-w-0 items-center gap-2 text-left">
        <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ring-1 ring-inset
          ${medals[entry.rank] ?? "bg-elevated text-slate-300 ring-slate-600"}`}>{initials}</span>
        <span className="min-w-0 font-semibold wrap-anywhere">
          {entry.name}{mine && <span className="ml-1 text-xs text-green-300">(You)</span>}
        </span>
      </div>
      <span className="text-slate-300">{entry.correctPredictions}</span>
      <span className="text-slate-300">{entry.accuracy}%</span>
      <strong className="text-green-300">{entry.totalPoints}</strong>
    </li>
  );
}
