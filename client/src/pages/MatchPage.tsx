import { lazy, Suspense, useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { EmptyState } from "../components/common/EmptyState";
import { RetryButton } from "../components/common/ErrorState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { CommentaryFeed } from "../components/commentary/CommentaryFeed";
import { MatchLayout } from "../components/layout/MatchLayout";
import { Leaderboard } from "../components/leaderboard/Leaderboard";
import { PersonalRankCard } from "../components/leaderboard/PersonalRankCard";
import { PredictionCard } from "../components/predictions/PredictionCard";
import { PredictionHistory } from "../components/predictions/PredictionHistory";
import { AuthRequiredAction } from "../components/auth/AuthRequiredAction";
import { ChatPanel } from "../components/chat/ChatPanel";
import { useChatHistory } from "../features/chat/useChatHistory";
import { usePredictions } from "../features/predictions/usePredictions";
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
import { MatchAssistant, QuickAsk, useMatchAssistant } from "../components/assistant/MatchAssistant";
import { MatchSummaryPanel } from "../components/summary/MatchSummary";

const AnalyticsPanel = lazy(() => import("../components/analytics/AnalyticsPanel"));

export function MatchPage() {
  const dispatch = useAppDispatch();
  const { match, matchRunId, innings, striker, nonStriker, currentBowler, savedCard, initialization } = useAppSelector(selectMatch);
  const status = useAppSelector((state) => state.connection.status);
  const [chosen, setTab] = useState<Tab>();
  useEffect(() => {
    if (status === "OFFLINE" && initialization === "cached" && !chosen && savedCard) setTab("Scorecard");
  }, [status, initialization, chosen, savedCard]);
  const tab = chosen ?? "Live";
  const card = useLiveScorecard();
  const [desktop, setDesktop] = useState(() => window.matchMedia?.("(min-width: 1024px)").matches ?? true);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 1024px)");
    const resize = () => setDesktop(!!media?.matches);
    media?.addEventListener?.("change", resize);
    return () => media?.removeEventListener?.("change", resize);
  }, []);
  const assistant = useMatchAssistant(match?.id ?? "demo");
  const offline = status === "OFFLINE" || status === "RECONNECTING" || status === "ERROR" || initialization === "cached";
  const quickAsk = !offline && tab !== "Assistant" && tab !== "Fan Chat" &&
    <QuickAsk assistant={assistant} open={() => setTab("Assistant")} />;
  const predictions = usePredictions();
  useChatHistory();
  const run = `${match?.id}:${matchRunId}`;

  useEffect(() => {
    dispatch(connectToMatch("demo"));
    return () => { dispatch(disconnectFromMatch()); };
  }, [dispatch]);

  const unavailable = !match && offline;
  return (
    <MatchLayout
      chatOpen={tab === "Fan Chat" && !unavailable}
      scoreboard={match ? <LiveScoreboard first={card.first} /> : !unavailable && <LoadingSkeleton kind="score" />}
      tabs={!unavailable && <MatchTabs active={tab} onChange={setTab} />}
      showMobileSidebar={tab === "Live" || tab === "Predictions"}
      sidebar={initialization === "cached" && !card.data ? (
        <div className="panel sm:max-lg:col-span-2">
          <EmptyState>Reconnect to load player stats and the current over.</EmptyState>
        </div>
      ) : !unavailable && <>
        {match && <div className={tab === "Predictions" ? "sm:max-lg:col-span-2" : "hidden lg:block"}>
          <PredictionCard key={run} data={predictions} />
        </div>}
        <div className={tab === "Predictions" ? "hidden lg:contents" : "contents"}>
        <BattingTable card={card.current} loading={card.loading} />
        <BowlingTable card={card.current} loading={card.loading} />
        {card.failed && (
          <div className="panel flex items-center justify-between gap-3 px-4 py-3 text-sm text-amber-200">
            <p role="alert">Player stats unavailable.</p><RetryButton onRetry={card.retry} />
          </div>
        )}
        {desktop && quickAsk}
        <CurrentOver />
        </div>
        {match && tab !== "Leaderboard" && <div className="hidden lg:block">
          <Leaderboard data={predictions} onExpand={() => {
            setTab("Leaderboard");
            document.getElementById("match-panel")?.scrollIntoView?.({ block: "start" });
          }} />
        </div>}
      </>}
    >
      {!unavailable && (
        <div role="tabpanel" aria-label={tab} id="match-panel" tabIndex={0} className="min-w-0">
          {!desktop && quickAsk && <div className="mb-4">{quickAsk}</div>}
          {offline && ["Assistant", "Analytics", "Summary"].includes(tab) ? <EmptyState>Reconnect to use {tab}. Saved scores remain available in Scorecard.</EmptyState> : tab === "Fan Chat" ? <ChatPanel key={match?.id} /> : tab === "Leaderboard" || tab === "Predictions" ? (
            <div className="space-y-4 sm:space-y-5">
              <PersonalRankCard data={predictions} />
              {tab === "Leaderboard" ? <Leaderboard key={run} data={predictions} /> :
                predictions.user ? <PredictionHistory data={predictions} /> : (
                  <section className="panel p-5">
                    <h2 className="font-bold">My predictions</h2>
                    <p className="mt-2 text-sm text-muted">Sign in to track your picks, points and rank for this match.</p>
                    <AuthRequiredAction className="mt-3 min-h-11 text-sm font-bold text-green-300">Sign in</AuthRequiredAction>
                  </section>
                )}
            </div>
          ) : tab === "Analytics" ? (
            <Suspense fallback={<section className="panel p-5" role="status">Loading analytics…</section>}>
              <AnalyticsPanel key={run} />
            </Suspense>
          ) : tab === "Assistant" ? <MatchAssistant assistant={assistant} /> :
            tab === "Summary" ? <MatchSummaryPanel key={run} runId={matchRunId} matchId={match?.id ?? "demo"} /> :
            tab === "Scorecard" ? <Scorecard key={run} card={card.data} wickets={card.wickets}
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
