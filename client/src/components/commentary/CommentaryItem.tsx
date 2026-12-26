import { memo } from "react";
import { deliveryText } from "../../features/match/matchDisplay";
import type { Ball } from "../../services/contracts";
import { DeliveryBadge } from "../match/DeliveryBadge";

export const CommentaryItem = memo(function CommentaryItem({ ball }: { ball: Ball }) {
  return (
    <li className="comment-row">
      <span className="over-label"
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
        <span className="self-start rounded-full border border-primary/30 px-2 py-1 text-[10px] font-bold tracking-wide text-primary uppercase sm:block"
          title="AI-generated commentary">AI</span>
      )}
      {ball.isWicket && <span className="hidden self-start text-xs font-bold tracking-wide text-red-400 uppercase sm:block">Wicket</span>}
    </li>
  );
});
