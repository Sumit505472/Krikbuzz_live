import { useEffect, useEffectEvent, useState } from "react";
import { useAppSelector } from "../../app/hooks";
import { matchApi } from "../../services/matchApi";

export function useLiveAnalytics() {
  const { match, matchRunId, lastProcessedSeq, initialization } = useAppSelector((state) => state.match);
  const connection = useAppSelector((state) => state.connection.status);
  const [fetchAnalytics, { currentData, isFetching, isError, isUninitialized }] =
    matchApi.endpoints.getAnalytics.useLazyQuery();
  const [requested, setRequested] = useState("");
  const id = match?.id;
  const ready = initialization === "ready" && (connection === "LIVE" || match?.status !== "live");
  const revision = `${id}:${matchRunId}:${lastProcessedSeq}`;
  const sameMatch = currentData?.matchId === id && currentData?.matchRunId === matchRunId;
  const data = sameMatch && currentData.asOfSequence <= lastProcessedSeq ? currentData : undefined;
  const needsUpdate = ready && !isFetching && (isUninitialized || requested !== revision) &&
    (!sameMatch || currentData.asOfSequence < lastProcessedSeq);

  function retry() {
    if (!id) return;
    setRequested(revision);
    void fetchAnalytics(id);
  }

  // Read the latest cursor when the timer fires. A burst of replay frames cannot
  // keep postponing the request, and a pending fetch always gets to finish.
  const refresh = useEffectEvent(retry);
  useEffect(() => {
    if (!ready) setRequested("");
    if (!id || !needsUpdate) return;
    const timer = setTimeout(refresh, 250);
    return () => clearTimeout(timer);
  }, [id, matchRunId, ready, needsUpdate]);

  return {
    data, retry, isError, offline: connection === "OFFLINE" || connection === "ERROR",
    updating: !!data && data.asOfSequence < lastProcessedSeq,
  };
}
