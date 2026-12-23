import { skipToken } from "@reduxjs/toolkit/query";
import { useState } from "react";
import { useAppSelector } from "../../app/hooks";
import { useGetLeaderboardQuery, useGetMyRankQuery } from "../../services/leaderboardApi";
import { useGetMyPredictionsQuery, useGetOpportunityQuery } from "../../services/predictionApi";
import { matchProgress } from "../match/matchDisplay";
import { selectMatch } from "../match/matchSelectors";

export function usePredictions() {
  const match = useAppSelector(selectMatch);
  const { matchRunId, innings, recentDeliveries } = match;
  const { user, session } = useAppSelector((state) => state.auth);
  const { latest, connection } = useAppSelector((state) => state.leaderboard);
  const live = useAppSelector((state) => state.connection.status === "LIVE");
  const [submission, refreshPicks] = useState(0);
  const matchId = match.match?.id ?? "";
  const ready = live && !!matchId && match.initialization === "ready";
  const scope = { matchId, matchRunId };
  const sameRun = (value?: typeof scope) => value?.matchId === matchId && value.matchRunId === matchRunId;
  const event = sameRun(latest ?? undefined) ? latest : null;

  // The first attempt (even a wide) starts an over. Ordinary deliveries share
  // one query key until the sixth legal ball or an early innings finish.
  const last = recentDeliveries.at(-1);
  const started = last?.innings === innings ? last : undefined;
  const ended = !!started && started.isLegal && started.score.legalBalls % 6 === 0;
  const terminal = !!matchProgress(match).result || match.score?.wickets === 10;
  const windowKey = [connection, session, submission, innings, started?.over, ended, terminal].join(":");
  const opportunity = useGetOpportunityQuery(ready ? { ...scope, revision: windowKey } : skipToken);

  // A settlement changes the cache key. Late responses resolve into their old
  // keys. Only complete REST results populate the full standings cache.
  const revision = `${connection}:${event?.throughSeq ?? 0}`;
  const standings = useGetLeaderboardQuery(ready ? { ...scope, revision } : skipToken);
  const privateArgs = ready && user ? {
    ...scope, userId: user.id, session, revision: `${revision}:${submission}`,
  } : skipToken;
  const history = useGetMyPredictionsQuery(privateArgs);
  const personal = useGetMyRankQuery(privateArgs);

  // Keep the previous same-run view during a refresh or outage. Only a fresh
  // opportunity and personal history may enable a submission.
  const window = sameRun(opportunity.data) ? opportunity.data : undefined;
  const picks = user && history.data?.session === session && sameRun(history.data)
    ? history.data.predictions : undefined;
  const rank = user && personal.data?.userId === user.id && sameRun(personal.data) ? personal.data : undefined;
  const full = sameRun(standings.data) ? standings.data?.leaderboard : undefined;
  const top = standings.currentData && sameRun(standings.currentData) ? full : event?.leaderboard ?? full;
  const canSubmit = ready && !!window?.isOpen && !!window.over && !!window.innings &&
    sameRun(opportunity.currentData) && !opportunity.isFetching && !opportunity.isError &&
    (!started || window.innings !== started.innings || window.over > started.over) &&
    (!user || (!!picks && !!history.currentData && !history.isFetching && !history.isError));

  return {
    matchId, matchRunId, user, session, live, window, picks, rank, top, full, canSubmit,
    opportunity, history, standings, personal,
    refresh: () => refreshPicks((value) => value + 1),
  };
}

export type PredictionData = ReturnType<typeof usePredictions>;
