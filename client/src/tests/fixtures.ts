import type { Ball, MatchSnapshot } from "../services/contracts";

const striker = { id: "p1", name: "Batter", battingOrder: 1 };
const partner = { id: "p2", name: "Partner", battingOrder: 2 };
const bowler = { id: "p3", name: "Bowler", battingOrder: 7 };
const teamA = { id: "a", name: "Team A", abbreviation: "TA" };
const teamB = { id: "b", name: "Team B", abbreviation: "TB" };
const score = { totalRuns: 41, wickets: 2, legalBalls: 35, overs: "5.5", runRate: 7.03 };

export function ball(seq: number, fields: Partial<Ball> = {}): Ball {
  return {
    type: "ball", matchId: "demo", matchRunId: "run1", innings: 1, seq,
    over: 6, deliveryNumber: 6, batter: striker, nonStriker: partner, bowler,
    isLegal: true, isWicket: false, dismissedPlayer: null, extraRuns: 0, extraType: null,
    batterRuns: 4, totalRuns: 4, commentary: null, timestamp: "2026-12-22T10:05:00.000Z",
    score: { totalRuns: 45, wickets: 2, legalBalls: 36, overs: "6.0", runRate: 7.5 },
    ...fields,
  };
}

export function snapshot(seq = 40, id = "demo"): MatchSnapshot {
  return {
    match: { id, teamA, teamB, status: "live", oversPerInnings: 20 },
    currentMatchRunId: "run1", currentSeq: seq,
    currentInnings: {
      ...score, inningsNumber: 1, battingTeam: teamA, bowlingTeam: teamB,
      striker, nonStriker: partner, bowler, target: null,
      requiredRunRate: null, remainingLegalDeliveries: 85, remainingRuns: null,
      currentOver: { overNumber: 6, deliveryCount: 5, legalBalls: 5, totalRuns: 3, status: "live" },
    },
    last12Deliveries: seq ? [ball(seq, { matchId: id, score })] : [],
  };
}
