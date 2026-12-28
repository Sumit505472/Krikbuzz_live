import { useEffect, useRef } from "react";
import { useAppDispatch } from "../../app/hooks";
import type { Scorecard } from "../../services/contracts";
import { scorecardSaved, type MatchState } from "./matchSlice";
import { makeSnapshot, saveScorecard } from "./scorecardStore";

export function useOfflineScorecard(state: MatchState, card: Scorecard | undefined, live: boolean) {
  const dispatch = useAppDispatch();
  const last = useRef("");
  useEffect(() => {
    const { match, matchRunId: run, lastProcessedSeq: seq } = state;
    if (state.savedSeq === seq || !live || !match || !run || !Array.isArray(card?.wickets) ||
        typeof indexedDB === "undefined") return;
    const revision = JSON.stringify([match.id, run, seq]);
    if (last.current === revision) return;
    const saved = makeSnapshot(state, card, card.wickets);
    if (!saved) return;
    last.current = revision;
    void saveScorecard(saved).then(written => {
      if (written) dispatch(scorecardSaved({ id: saved.match.id, wickets: saved.wickets, seq, run, time: saved.cachedAt }));
    });
  }, [state, card, live, dispatch]);
}
