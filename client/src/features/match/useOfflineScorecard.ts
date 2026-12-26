import { useEffect, useRef, useState } from "react";
import { useAppDispatch } from "../../app/hooks";
import type { Scorecard } from "../../services/contracts";
import { scorecardSaved, type MatchState } from "./matchSlice";
import { prepareSnapshot, saveScorecard, validCard, type Wicket } from "./scorecardStore";

export function useOfflineScorecard(state: MatchState, card: Scorecard | undefined, live: boolean) {
  const dispatch = useAppDispatch();
  const [falls, setFalls] = useState<{ run: string; wickets: Wicket[] }>();
  const last = useRef("");
  useEffect(() => {
    const { match, matchRunId: run, lastProcessedSeq: seq } = state;
    if (state.savedSeq === seq || !live || !card || !match || !run || !validCard(card, match, run)) return;
    const revision = JSON.stringify([match.id, run, seq]);
    if (last.current === revision) return;
    let cancelled = false;
    async function persist(data: Scorecard, runId: string) {
      const previous = state.savedWickets ?? (falls?.run === runId ? falls.wickets : []);
      const saved = await prepareSnapshot(dispatch, state, data, previous);
      if (!saved || cancelled) return;
      const { wickets } = saved;
      last.current = revision;
      if (falls?.run !== runId || falls.wickets.length !== wickets.length) setFalls({ run: runId, wickets });
      if (typeof indexedDB !== "undefined" && await saveScorecard(saved)) {
        dispatch(scorecardSaved({ id: saved.match.id, wickets, seq, run: runId, time: saved.cachedAt }));
      }
    }
    void persist(card, run).catch(() => {
      if (!cancelled) console.warn("Could not verify the offline scorecard history.");
    });
    return () => { cancelled = true; };
  }, [state, card, live, dispatch, falls]);
  return state.savedSeq === state.lastProcessedSeq ? state.savedWickets :
    falls?.run === state.matchRunId ? falls.wickets : state.savedWickets;
}
