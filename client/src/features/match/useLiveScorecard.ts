import { useOfflineScorecard } from "./useOfflineScorecard";
import { useEffect, useRef } from "react";
import { useAppSelector } from "../../app/hooks";
import { matchApi } from "../../services/matchApi";
import { selectMatch } from "./matchSelectors";

export function useLiveScorecard() {
  const state = useAppSelector(selectMatch);
  const { match, matchRunId, innings, lastProcessedSeq, savedSeq, initialization } = state;
  const live = useAppSelector((state) => state.connection.status === "LIVE");
  const [fetchCard, { currentData, isFetching, isError, isUninitialized }] =
    matchApi.endpoints.getScorecard.useLazyQuery();
  const requested = useRef("");
  const wasLive = useRef(live);
  const id = match?.id;
  const revision = `${id}:${matchRunId}:${innings}:${lastProcessedSeq}`;

  // One shared request for both tables. Collapse replay bursts and let a pending
  // read finish before checking whether a newer delivery requires a refresh.
  useEffect(() => {
    if (isUninitialized) requested.current = "";
    if (live && !wasLive.current) requested.current = "";
    wasLive.current = live;
    if (!id || initialization !== "ready" || !live) return;
    if (isFetching || requested.current === revision) return;
    const timer = setTimeout(() => {
      requested.current = revision;
      void fetchCard(id, savedSeq === lastProcessedSeq);
    }, 120);
    return () => clearTimeout(timer);
  }, [fetchCard, id, initialization, isError, isFetching, isUninitialized, live, match?.status, matchRunId, revision, lastProcessedSeq, savedSeq]);

  const fresh = currentData?.matchId === id && currentData?.matchRunId === matchRunId
    ? currentData : undefined;
  const card = fresh ?? state.savedCard;
  useOfflineScorecard(state, !isFetching && !isError ? fresh : undefined, live);
  return {
    data: card, wickets: card?.wickets ?? state.savedWickets,
    current: card?.innings.find((item) => item.inningsNumber === innings),
    first: card?.innings.find((item) => item.inningsNumber === 1),
    loading: !card && !isError && (isFetching || (!!id && initialization === "ready" && (live || match?.status === "completed")) || (isUninitialized && !match)),
    failed: live && isError,
    retry: () => { if (id) void fetchCard(id); },
  };
}

export type LiveScorecard = ReturnType<typeof useLiveScorecard>;
