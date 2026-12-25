import type { Prisma } from "../generated/prisma/client.js";
import {
  calculateRunRate,
  formatOvers,
} from "../cricket/rules.js";

export const deliverySelect = {
  id: true,
  matchId: true,
  seq: true,
  deliveryNumber: true,
  batterRuns: true,
  extraRuns: true,
  extraType: true,
  isLegal: true,
  isWicket: true,
  dismissedPlayer: {
    select: { id: true, name: true },
  },
  scoreAfter: true,
  wicketsAfter: true,
  legalBallsAfter: true,
  commentary: true,
  commentaryStatus: true,
  commentarySource: true,
  commentaryModel: true,
  commentaryUpdatedAt: true,
  createdAt: true,
  batter: {
    select: { id: true, name: true },
  },
  nonStriker: {
    select: { id: true, name: true },
  },
  bowler: {
    select: { id: true, name: true },
  },
  over: {
    select: {
      overNumber: true,
      innings: {
        select: {
          matchRunId: true,
          inningsNumber: true,
        },
      },
    },
  },
} satisfies Prisma.BallSelect;

export type DeliveryRecord = Prisma.BallGetPayload<{
  select: typeof deliverySelect;
}>;

export function serializeDelivery(ball: DeliveryRecord) {
  return {
    type: "ball" as const,
    matchId: ball.matchId,
    matchRunId: ball.over.innings.matchRunId,
    seq: ball.seq,
    innings: ball.over.innings.inningsNumber,
    over: ball.over.overNumber,
    deliveryNumber: ball.deliveryNumber,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    batterRuns: ball.batterRuns,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    totalRuns: ball.batterRuns + ball.extraRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    dismissedPlayer: ball.dismissedPlayer,
    score: {
      totalRuns: ball.scoreAfter,
      wickets: ball.wicketsAfter,
      legalBalls: ball.legalBallsAfter,
      overs: formatOvers(ball.legalBallsAfter),
      runRate: calculateRunRate(ball.scoreAfter, ball.legalBallsAfter),
    },
    commentary: ball.commentary,
    commentaryStatus: ball.commentaryStatus,
    commentarySource: ball.commentarySource,
    commentaryModel: ball.commentaryModel,
    timestamp: ball.createdAt.toISOString(),
  };
}

export type SerializedDelivery = ReturnType<typeof serializeDelivery>;
