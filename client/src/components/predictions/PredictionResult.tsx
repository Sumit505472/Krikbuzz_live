import type { HistoryEntry } from "../../services/predictionApi";
import { bucketLabel } from "./PredictionOptions";

export function resultLabel(entry: HistoryEntry) {
  if (entry.status === "pending") return { text: "Pending", color: "text-amber-300" };
  if (entry.status === "void") return { text: "Void · No points awarded", color: "text-muted" };
  if (entry.points === 10) return { text: "Exact · +10 pts", color: "text-green-300" };
  if (entry.points === 3) return { text: "Adjacent · +3 pts", color: "text-blue-300" };
  return { text: "Incorrect · 0 pts", color: "text-slate-300" };
}

export function PredictionResult({ entry }: { entry: HistoryEntry }) {
  const result = resultLabel(entry);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs" role="status">
      <span className="text-slate-300">Over {entry.over} · {bucketLabel(entry.bucket)} runs</span>
      <strong className={result.color}>{entry.status === "pending" ? "Awaiting result" : result.text}</strong>
    </div>
  );
}
