import { memo } from "react";
import { deliveryText } from "../../features/match/matchDisplay";
import type { Ball } from "../../services/contracts";
import { DeliveryBadge } from "../match/DeliveryBadge";

export const CommentaryItem = memo(function CommentaryItem({ ball }: { ball: Ball }) {
  return (
    <li className="flex gap-3 border-t border-line/80 px-4 py-4 sm:gap-5 sm:px-6 sm:py-5">
      <span className="w-7 shrink-0 pt-1.5 text-center text-[13px] font-semibold text-slate-300 sm:w-9 sm:text-sm"
        aria-label={`Over ${ball.over}, delivery ${ball.deliveryNumber}`}>
        {ball.over - 1}.{ball.deliveryNumber}
      </span>
      <DeliveryBadge ball={ball} />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="text-sm leading-5 font-semibold sm:text-[15px]">
          {ball.bowler.name} <span className="font-normal text-muted">to</span> {ball.batter.name}
        </p>
        <p className="mt-1 text-[13px] leading-5 text-slate-300 sm:text-sm">{deliveryText(ball)}</p>
      </div>
      {ball.commentarySource === "AI" && (
        <span className="hidden self-start rounded-full border border-primary/30 px-2 py-1 text-[10px] font-bold tracking-wide text-primary uppercase sm:block"
          title="AI-generated commentary">AI</span>
      )}
      {ball.isWicket && <span className="hidden self-start text-xs font-bold tracking-wide text-red-400 uppercase sm:block">Wicket</span>}
    </li>
  );
});
