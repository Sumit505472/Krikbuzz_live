import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { EmptyState } from "../components/common/EmptyState";
import { RetryButton } from "../components/common/ErrorState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { CommentaryFeed } from "../components/commentary/CommentaryFeed";
import { MatchLayout } from "../components/layout/MatchLayout";
import { BattingTable } from "../components/match/BattingTable";
import { BowlingTable } from "../components/match/BowlingTable";
import { CurrentOver } from "../components/match/CurrentOver";
import { LiveScoreboard } from "../components/match/LiveScoreboard";
import { MatchInfo } from "../components/match/MatchInfo";
import { MatchTabs, type Tab } from "../components/match/MatchTabs";
import { Scorecard } from "../components/scorecard/Scorecard";
import { selectMatch } from "../features/match/matchSelectors";
import { useLiveScorecard } from "../features/match/useLiveScorecard";
import { connectToMatch, disconnectFromMatch } from "../middleware/websocketMiddleware";

export function MatchPage() {
  const dispatch = useAppDispatch();
  const { match, matchRunId, innings, striker, nonStriker, currentBowler, initialization } = useAppSelector(selectMatch);
  const status = useAppSelector((state) => state.connection.status);
  const [tab, setTab] = useState<Tab>("Live");
  const card = useLiveScorecard();

  useEffect(() => {
    dispatch(connectToMatch("demo"));
    return () => { dispatch(disconnectFromMatch()); };
  }, [dispatch]);

  const unavailable = !match && (status === "ERROR" || status === "OFFLINE");
  return (
    <MatchLayout
      scoreboard={match ? <LiveScoreboard first={card.first} /> : !unavailable && <LoadingSkeleton kind="score" />}
      tabs={!unavailable && <MatchTabs active={tab} onChange={setTab} />}
      showMobileSidebar={tab === "Live"}
      sidebar={initialization === "cached" ? (
        <div className="panel sm:max-lg:col-span-2">
          <EmptyState>Reconnect to load player stats and the current over.</EmptyState>
        </div>
      ) : !unavailable && <>
        <BattingTable card={card.current} loading={card.loading} />
        <BowlingTable card={card.current} loading={card.loading} />
        {card.failed && (
          <div className="panel flex items-center justify-between gap-3 px-4 py-3 text-sm text-amber-200">
            <p role="alert">Player stats unavailable.</p><RetryButton onRetry={card.retry} />
          </div>
        )}
        <CurrentOver />
      </>}
    >
      {!unavailable && (
        <div role="tabpanel" aria-label={tab} id="match-panel" tabIndex={0} className="min-w-0">
          {tab === "Scorecard" ? <Scorecard key={`${match?.id}:${matchRunId}`} card={card.data}
            activeInnings={innings} activeBatters={[striker?.id, nonStriker?.id].filter((id): id is string => !!id)}
            activeBowlerId={currentBowler?.id ?? null} loading={card.loading}
            failed={card.failed} onRetry={card.retry} /> : tab === "Match Info" ? <MatchInfo card={card} /> : (
            <CommentaryFeed key={`${tab}-${matchRunId}`} expanded={tab === "Commentary"} loading={!match} />
          )}
        </div>
      )}
    </MatchLayout>
  );
}
