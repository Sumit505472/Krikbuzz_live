import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../app/store";

export const selectMatch = (state: RootState) => state.match;
export const selectLastSix = createSelector(selectMatch, ({ recentDeliveries, innings }) =>
  recentDeliveries.filter((ball) => ball.innings === innings).slice(-6),
);
