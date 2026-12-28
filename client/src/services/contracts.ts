export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "fan";
}

export interface Credentials {
  token: string;
  user: User;
}

export interface MatchAssistantEvidence {
  label: string;
  value: string;
  type?: "MATCH_STAT" | "PLAYER_STAT";
}

export interface MatchAssistantAnswer {
  answer: string;
  category: string;
  source: "AI" | "DETERMINISTIC";
  matchId: string;
  asOfSequence: number;
  evidence: MatchAssistantEvidence[];
  isAnalysis: boolean;
  cached: boolean;
}

export interface MatchSummaryRecord {
  matchRunId?: string | null;
  runNumber?: number | null;
  id: string;
  matchId: string;
  inningsId: string | null;
  type: "INNINGS_1" | "INNINGS_2" | "MATCH";
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  source: "DETERMINISTIC" | "AI";
  headline: string | null;
  overview: string | null;
  keyHighlights: Array<{ title: string; description: string }>;
  turningPoints: Array<{ eventId: string; description: string }>;
  conclusion: string | null;
  statistics: Record<string, unknown>;
  model: string | null;
  asOfSequence: number;
  createdAt: string;
  updatedAt: string;
}

export interface Team {
  id: string;
  name: string;
  abbreviation: string;
}

export interface Player {
  id: string;
  name: string;
}

export interface Score {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export interface Probability {
  kind: "heuristic" | "win" | "tie";
  defending: number;
  chasing: number;
}

interface AnalyticsTotals {
  runs: number;
  legalBalls: number;
  runRate: number | null;
}

export interface MatchAnalytics {
  matchId: string;
  matchRunId: string | null;
  asOfSequence: number;
  status: MatchInfo["status"];
  probability: Probability | null;
  probabilityHistory: Array<Probability & { seq: number; overs: string; runs: number; wickets: number }>;
  innings: Array<{
    inningsNumber: number;
    battingTeam: Team;
    target: number | null;
    overs: Array<AnalyticsTotals & {
      over: number;
      wickets: number;
      cumulativeRuns: number;
      requiredRunRate: number | null;
    }>;
    partnerships: Array<AnalyticsTotals & { batters: string[] }>;
    phases: Array<AnalyticsTotals & { name: string; fromOver: number; toOver: number; wickets: number }>;
  }>;
  keyEvents: Array<{
    seq: number;
    innings: number;
    over: number;
    deliveryNumber: number;
    type: "wicket" | "expensive_over" | "partnership" | "milestone";
    description: string;
  }>;
}

export interface Ball {
  type: "ball";
  matchId: string;
  matchRunId: string;
  seq: number;
  innings: number;
  over: number;
  deliveryNumber: number;
  batter: Player;
  nonStriker: Player;
  bowler: Player;
  batterRuns: number;
  extraRuns: number;
  extraType: "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE" | "PENALTY" | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissedPlayer: Player | null;
  score: Score;
  commentary: string | null;
  commentaryStatus?: "PENDING" | "GENERATING" | "GENERATED" | "FAILED";
  commentarySource?: "DETERMINISTIC" | "AI";
  commentaryModel?: string | null;
  timestamp: string;
}

export interface MatchInfo {
  id: string;
  status: "scheduled" | "live" | "completed" | "abandoned";
  teamA: Team;
  teamB: Team;
  oversPerInnings: number;
}

export interface MatchSummary extends Omit<MatchInfo, "oversPerInnings"> {
  currentMatchRunId: string | null;
  inningsNumber: number | null;
  battingTeam: Team | null;
  bowlingTeam: Team | null;
  score: (Score & { target: number | null }) | null;
  currentSeq: number;
}

type SquadPlayer = Player & { battingOrder: number };

export interface Innings extends Score {
  inningsNumber: number;
  battingTeam: Team;
  bowlingTeam: Team;
  target: number | null;
  remainingRuns: number | null;
  requiredRunRate: number | null;
  remainingLegalDeliveries: number;
  striker: SquadPlayer | null;
  nonStriker: SquadPlayer | null;
  bowler: SquadPlayer | null;
  currentOver: {
    overNumber: number;
    status: "upcoming" | "live" | "completed";
    totalRuns: number;
    legalBalls: number;
    deliveryCount: number;
  } | null;
}

export interface MatchSnapshot {
  match: MatchInfo;
  currentMatchRunId: string | null;
  currentInnings: Innings | null;
  last12Deliveries: Ball[];
  currentSeq: number;
}

export type Wicket = { innings: number; seq: number; name: string; runs: number; number: number; overs: string };

export interface Scorecard {
  asOfSequence?: number;
  wickets?: Wicket[];
  matchId: string;
  matchRunId: string | null;
  ballsFacedConvention: string;
  innings: Array<{
    inningsNumber: number;
    battingTeam: Team;
    bowlingTeam: Team;
    batting: Array<{
      playerId: string;
      name: string;
      runs: number;
      ballsFaced: number;
      fours: number;
      sixes: number;
      strikeRate: number;
      dismissalStatus: "out" | "not_out" | "did_not_bat";
    }>;
    bowling: Array<{
      playerId: string;
      name: string;
      legalBalls: number;
      overs: string;
      runsConceded: number;
      wickets: number;
      economyRate: number;
    }>;
    summary: Score & {
      target: number | null;
      extras: { total: number; wides: number; noBalls: number };
    };
  }>;
}
