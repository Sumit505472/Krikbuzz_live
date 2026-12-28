import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../app/store";

export const selectMatch = (state: RootState) => state.match;
export const selectLastSix = createSelector(selectMatch, ({ recentDeliveries, innings }) =>
  recentDeliveries.filter((ball) => ball.innings === innings).slice(-6),
);

export const selectCurrentOver = createSelector(selectMatch, (state) => {
  const over = Math.floor((state.score?.legalBalls ?? 0) / 6) + 1;
  return {
    number: over,
    deliveries: state.recentDeliveries.filter((ball) =>
      ball.matchRunId === state.matchRunId && ball.innings === state.innings && ball.over === over),
  };
});

export const selectLastUpdate = createSelector(
  [selectMatch, (state: RootState) => state.connection],
  ({ recentDeliveries, cachedAt, liveSeq }, connection) => {
    const last = recentDeliveries.at(-1);
    if (last && last.seq === liveSeq && connection.lastDeliveryAt) return connection.lastDeliveryAt;
    return last ? Date.parse(last.timestamp) : cachedAt ?? connection.lastConnectedAt;
  },
);
