import { calculateRemainingBalls, calculateRequiredRunRate, calculateRunRate, formatOvers } from "../cricket/rules.js";
import { AppError } from "../utils/AppError.js";
import { estimateWinProbability, type Probability } from "./winProbability.service.js";

interface Innings {
  inningsNumber: number;
  totalRuns: number;
  legalBalls: number;
  wickets: number;
  target: number | null;
  battingTeam: { id: string; name: string; abbreviation: string };
}

interface Delivery {
  seq: number;
  deliveryNumber: number;
  over: { overNumber: number; innings: { inningsNumber: number } };
  batter: { name: string };
  nonStriker: { name: string };
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  isLegal: boolean;
  scoreAfter: number;
  wicketsAfter: number;
  legalBallsAfter: number;
}

interface Totals {
  runs: number;
  legalBalls: number;
  runRate: number | null;
}

interface OverStats extends Totals {
  over: number;
  wickets: number;
  cumulativeRuns: number;
  requiredRunRate: number | null;
}

interface Partnership extends Totals {
  batters: string[];
}

interface KeyEvent {
  seq: number;
  innings: number;
  over: number;
  deliveryNumber: number;
  type: "wicket" | "expensive_over" | "partnership" | "milestone";
  description: string;
}

interface HistoryPoint extends Probability {
  seq: number;
  overs: string;
  runs: number;
  wickets: number;
}

function totals(): Totals {
  return { runs: 0, legalBalls: 0, runRate: null };
}

export function matchPhases(maxOvers: number) {
  const powerplay = Math.max(1, Math.round(maxOvers * 0.3));
  const death = Math.max(1, Math.round(maxOvers * 0.25));
  return [
    { name: "Powerplay", fromOver: 1, toOver: powerplay },
    { name: "Middle", fromOver: powerplay + 1, toOver: maxOvers - death },
    { name: "Death", fromOver: Math.max(powerplay + 1, maxOvers - death + 1), toOver: maxOvers },
  ].filter((phase) => phase.fromOver <= phase.toOver)
    .map((phase) => ({ ...phase, ...totals(), wickets: 0 }));
}

function rate(runs: number, legalBalls: number) {
  return legalBalls ? calculateRunRate(runs, legalBalls) : null;
}

export function calculateAnalytics(innings: Innings[], deliveries: Delivery[], maxOvers: number) {
  const keyEvents: KeyEvent[] = [];
  const probabilityHistory: HistoryPoint[] = [];
  let probability: Probability | null = null;

  const results = [];
  for (const inning of innings) {
    const { inningsNumber, battingTeam, target } = inning;
    const overs: OverStats[] = [];
    const partnerships: Partnership[] = [];
    const phases = matchPhases(maxOvers);
    const balls = deliveries.filter((ball) => ball.over.innings.inningsNumber === inningsNumber);
    let runs = 0;
    let legalBalls = 0;
    let wickets = 0;
    for (const [index, ball] of balls.entries()) {
      const { seq, deliveryNumber, over: { overNumber: over } } = ball;
      const phase = phases.find((p) => p.fromOver <= over && over <= p.toOver);
      if (!phase || over !== Math.floor(legalBalls / 6) + 1) {
        throw new AppError("Inconsistent analytics over history", 409);
      }
      if (!overs[over - 1]) {
        overs.push({ over, ...totals(), wickets: 0, cumulativeRuns: 0, requiredRunRate: null });
      }
      if (!partnerships[wickets]) {
        partnerships.push({ ...totals(), batters: [ball.batter.name, ball.nonStriker.name] });
      }
      const stand = partnerships[wickets];
      const current = overs[over - 1];
      const added = ball.batterRuns + ball.extraRuns;
      runs += added;
      legalBalls += Number(ball.isLegal);
      wickets += Number(ball.isWicket);
      if (runs !== ball.scoreAfter || wickets !== ball.wicketsAfter || legalBalls !== ball.legalBallsAfter) {
        throw new AppError("Incomplete analytics delivery history", 409);
      }

      for (const stats of [stand, phase, current]) {
        stats.runs += added;
        stats.legalBalls += Number(ball.isLegal);
      }
      stand.runRate = rate(stand.runs, stand.legalBalls);
      phase.runRate = rate(phase.runs, phase.legalBalls);
      phase.wickets += Number(ball.isWicket);
      current.wickets += Number(ball.isWicket);
      current.cumulativeRuns = runs;
      current.runRate = rate(runs, legalBalls);
      current.requiredRunRate = target === null || wickets === 10 ? null :
        calculateRequiredRunRate(target, runs, calculateRemainingBalls(maxOvers, legalBalls));

      const event = (type: KeyEvent["type"], description: string) => {
        keyEvents.push({ seq, innings: inningsNumber, over, deliveryNumber, type, description });
      };
      if (ball.isWicket) event("wicket", `${ball.batter.name} out at ${runs}/${wickets}`);
      if (current.runs >= 15 && current.runs - added < 15) {
        event("expensive_over", `Over ${over} reached ${current.runs} runs`);
      }
      if (stand.runs >= 50 && stand.runs - added < 50) {
        event("partnership", `50-run stand for ${stand.batters.join(" and ")}`);
      }
      const milestone = Math.floor(runs / 50) * 50;
      if (runs - added < milestone) event("milestone", `${battingTeam.name} reached the ${milestone}-run mark`);

      if (inningsNumber === 2) {
        // Subtract the snapshot immediately before the last 12 deliveries, including extras.
        const before = balls[index - 12];
        probability = estimateWinProbability({
          target, maxOvers, totalRuns: runs, legalBalls, wickets, phase,
          recentRuns: runs - (before?.scoreAfter ?? 0),
          recentLegalBalls: legalBalls - (before?.legalBallsAfter ?? 0),
        });
        if (probability) {
          probabilityHistory.push({ seq, overs: formatOvers(legalBalls), runs, wickets, ...probability });
        }
      }
    }
    if (runs !== inning.totalRuns || wickets !== inning.wickets || legalBalls !== inning.legalBalls) {
      throw new AppError("Incomplete analytics delivery history", 409);
    }
    results.push({ inningsNumber, battingTeam, target, overs, partnerships, phases });
  }

  return { probability, probabilityHistory, innings: results, keyEvents };
}
