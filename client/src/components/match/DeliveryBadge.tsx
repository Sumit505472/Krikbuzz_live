import { runsLabel } from "../../features/match/matchDisplay";
import type { Ball } from "../../services/contracts";

const extras = { NO_BALL: "NB", WIDE: "WD", BYE: "B", LEG_BYE: "LB", PENALTY: "P" };

export function deliveryLabel(ball: Ball) {
  if (ball.isWicket) return "W";
  if (ball.extraType) {
    const extra = extras[ball.extraType];
    return ball.batterRuns ? `${extra}+${ball.batterRuns}` : extra;
  }
  return String(ball.batterRuns);
}

function badgeStyle(ball: Ball) {
  if (ball.isWicket) return "border-red-400/60 bg-danger/25 text-red-300";
  if (ball.extraType === "NO_BALL") return "border-orange-400/50 bg-orange-500/20 text-orange-300";
  if (ball.extraType) return "border-amber-400/50 bg-amber-400/15 text-amber-300";
  if (ball.batterRuns === 4) return "border-blue-400/75 bg-accent/30 text-blue-200";
  if (ball.batterRuns === 6) return "border-violet-400/70 bg-purple/35 text-violet-200";
  if (ball.batterRuns === 0) return "border-slate-600/70 bg-slate-700/40 text-slate-300";
  return "border-slate-500/50 bg-slate-600/60 text-white";
}

export function DeliveryBadge({ ball, latest = false }: { ball: Ball; latest?: boolean }) {
  const label = deliveryLabel(ball);
  const description = ball.isWicket ? "Wicket" : ball.extraType
    ? `${ball.extraType.replace("_", " ")}, ${runsLabel(ball.totalRuns)}`
    : ball.totalRuns === 0 ? "Dot ball" : runsLabel(ball.totalRuns);
  return (
    <span role="img" aria-label={`${latest ? "Latest ball, " : ""}${description}`}
      className={`ball-badge ${badgeStyle(ball)} ${latest ? "ring-1 ring-green-400 ring-offset-2 ring-offset-panel" : ""} ${label.length > 2 ? "px-1.5 text-[11px]" : "text-[13px]"}`}>
      {label}
    </span>
  );
}
