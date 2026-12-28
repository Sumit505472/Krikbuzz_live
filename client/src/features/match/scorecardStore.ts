import type { Ball, MatchInfo, Player, Score, Scorecard, Team, Wicket } from "../../services/contracts";
import { count, isBall, isMatch, isScore, record } from "../../services/validation";
import { matchProgress } from "./matchDisplay";
import type { MatchState } from "./matchSlice";

export type { Wicket } from "../../services/contracts";
export interface SavedScorecard {
  version: 1;
  match: MatchInfo;
  matchRunId: string;
  lastProcessedSeq: number;
  cachedAt: number;
  innings: number;
  requiredRunRate: number | null;
  result: string | null;
  striker: Player | null;
  nonStriker: Player | null;
  currentBowler: Player | null;
  recentDeliveries: Ball[];
  card: Scorecard;
  wickets: Wicket[];
}

const text = (s: unknown) => typeof s === "string" && s.length > 0;
const rate = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
const player = (p: Player | null) => p === null || (record(p) && text(p.name) && text(p.id));
const team = (t: Team) => record(t) && player(t) && text(t.abbreviation);
const overs = (n: number) => `${Math.floor(n / 6)}.${n % 6}`;

export function validCard(card: Scorecard, match: MatchInfo, run: string): boolean {
  return !!card && card.matchId === match.id && card.matchRunId === run &&
    typeof card.ballsFacedConvention === "string" && Array.isArray(card.innings) &&
    card.innings.length >= 1 && card.innings.length <= 2 && card.innings.every((row, i) => {
      if (!row || row.inningsNumber !== i + 1 || !team(row.battingTeam) || !team(row.bowlingTeam)) return false;
      const ids = [match.teamA.id, match.teamB.id];
      const { summary: s, batting, bowling } = row;
      return ids.includes(row.battingTeam.id) && ids.includes(row.bowlingTeam.id) &&
        row.battingTeam.id !== row.bowlingTeam.id && (i === 0 || row.battingTeam.id === card.innings[0].bowlingTeam.id) &&
        isScore(s) && s.overs === overs(s.legalBalls) && s.legalBalls <= match.oversPerInnings * 6 &&
        (i === 0 ? s.target === null : count(s.target)) && !!s.extras &&
        [s.extras.total, s.extras.wides, s.extras.noBalls].every(count) &&
        Array.isArray(batting) && batting.length > 0 && batting.length <= 11 && batting.every(b =>
          b && text(b.playerId) && text(b.name) && [b.runs, b.ballsFaced, b.fours, b.sixes].every(count) &&
          rate(b.strikeRate) && ["out", "not_out", "did_not_bat"].includes(b.dismissalStatus)) &&
        Array.isArray(bowling) && bowling.length <= 11 && bowling.every(b =>
          b && text(b.playerId) && text(b.name) && [b.legalBalls, b.runsConceded, b.wickets].every(count) &&
          b.overs === overs(b.legalBalls) && rate(b.economyRate));
    });
}

function valid(value: SavedScorecard, id: string) {
  if (!value || value.version !== 1 || !isMatch(value.match, id) || !text(value.matchRunId) ||
      !count(value.cachedAt) || value.cachedAt > 8.64e15 || !count(value.lastProcessedSeq) || !validCard(value.card, value.match, value.matchRunId) ||
      value.innings !== value.card.innings.length || !(value.requiredRunRate === null || rate(value.requiredRunRate)) ||
      !(value.result === null || text(value.result)) || ![value.striker, value.nonStriker, value.currentBowler].every(player)) return false;
  const { recentDeliveries: balls, wickets, lastProcessedSeq: seq } = value;
  return Array.isArray(balls) && balls.length <= 12 && balls.every((b, i) => isBall(b, id) &&
    b.matchRunId === value.matchRunId && b.seq === seq - balls.length + i + 1) &&
    Array.isArray(wickets) && wickets.length <= 20 && wickets.every((w, i) =>
      w && count(w.seq) && w.seq <= seq && (!i || w.seq > wickets[i - 1].seq) &&
      text(w.name) && count(w.runs) && count(w.number) && typeof w.overs === "string" &&
      /^\d+\.[0-5]$/.test(w.overs) && (w.innings === 1 || w.innings === 2)) &&
    value.card.innings.every(row => {
      const falls = wickets.filter(w => w.innings === row.inningsNumber);
      return falls.length === row.summary.wickets && falls.every((w, i) => w.number === i + 1 && w.runs <= row.summary.totalRuns);
    });
}

// Project public fields explicitly. Runtime responses can contain more than their TypeScript types.
const publicPlayer = ({ id, name }: Player) => ({ id, name });
const publicTeam = (t: Team) => ({ ...publicPlayer(t), abbreviation: t.abbreviation });
const publicScore = ({ totalRuns, wickets, overs, legalBalls, runRate }: Score) =>
  ({ totalRuns, wickets, overs, legalBalls, runRate });
function publicBall(b: Ball): Ball {
  const { type, seq, matchId, matchRunId, innings, over, deliveryNumber, batterRuns, extraRuns,
    extraType, totalRuns, isLegal, isWicket, commentary, timestamp } = b;
  return { type, seq, matchId, matchRunId, innings, over, deliveryNumber, batterRuns, extraRuns,
    extraType, totalRuns, isLegal, isWicket, commentary, timestamp, score: publicScore(b.score),
    batter: publicPlayer(b.batter), nonStriker: publicPlayer(b.nonStriker), bowler: publicPlayer(b.bowler),
    dismissedPlayer: b.dismissedPlayer && publicPlayer(b.dismissedPlayer) };
}

export function makeSnapshot(state: MatchState, card: Scorecard, wickets: Wicket[]): SavedScorecard | null {
  const { match, matchRunId, score, innings, lastProcessedSeq, striker, nonStriker, currentBowler } = state;
  if (state.initialization !== "ready" || !match || !matchRunId || !score || !innings ||
      (card.asOfSequence !== undefined && card.asOfSequence !== lastProcessedSeq) ||
      !validCard(card, match, matchRunId) || innings !== card.innings.length) return null;
  const current = card.innings[innings - 1].summary;
  if (score.totalRuns !== current.totalRuns || score.wickets !== current.wickets ||
      score.legalBalls !== current.legalBalls) return null;
  const { result, needed, remaining } = matchProgress(state);
  const saved: SavedScorecard = {
    version: 1, matchRunId, lastProcessedSeq, cachedAt: Date.now(), innings, result,
    requiredRunRate: state.requiredRunRate ?? (needed !== null && remaining ? needed * 6 / remaining : null),
    match: { id: match.id, status: match.status, oversPerInnings: match.oversPerInnings,
      teamA: publicTeam(match.teamA), teamB: publicTeam(match.teamB) },
    striker: striker && publicPlayer(striker), nonStriker: nonStriker && publicPlayer(nonStriker),
    currentBowler: currentBowler && publicPlayer(currentBowler),
    recentDeliveries: state.recentDeliveries.slice(-12).map(publicBall),
    wickets: wickets.map(({ innings, seq, name, runs, number, overs }) => ({ innings, seq, name, runs, number, overs })),
    card: {
      matchId: match.id, matchRunId, ballsFacedConvention: card.ballsFacedConvention,
      innings: card.innings.map(({ inningsNumber, battingTeam, bowlingTeam, batting, bowling, summary }) => ({
        inningsNumber, battingTeam: publicTeam(battingTeam), bowlingTeam: publicTeam(bowlingTeam),
        batting: batting.map(({ playerId, name, runs, ballsFaced, fours, sixes, strikeRate, dismissalStatus }) =>
          ({ playerId, name, runs, ballsFaced, fours, sixes, strikeRate, dismissalStatus })),
        bowling: bowling.map(({ playerId, name, legalBalls, overs, runsConceded, wickets, economyRate }) =>
          ({ playerId, name, legalBalls, overs, runsConceded, wickets, economyRate })),
        summary: { ...publicScore(summary), target: summary.target, extras: {
          total: summary.extras.total, wides: summary.extras.wides, noBalls: summary.extras.noBalls,
        } },
      })),
    },
  };
  return valid(saved, match.id) ? saved : null;
}

const storeName = "scorecards";
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("krikbuzz-public", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: "match.id" }).createIndex("saved", "cachedAt");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error("Scorecard storage blocked"));
    };
    request.onsuccess = () => resolve(request.result);
  });
}

// Read, compare and replace in one transaction so older responses and other tabs cannot rewind a match.
async function access(id: string, next?: SavedScorecard): Promise<SavedScorecard | null> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, next ? "readwrite" : "readonly");
      const store = tx.objectStore(storeName);
      let result: SavedScorecard | null = null;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error("Scorecard transaction aborted"));
      const read = store.get(id);
      read.onsuccess = () => {
        const old: SavedScorecard = read.result;
        if (valid(old, id)) result = old;
        if (!next || (result && result.lastProcessedSeq >= next.lastProcessedSeq)) return;
        store.put(next);
        result = next;
        const keys = store.index("saved").getAllKeys();
        keys.onsuccess = () => keys.result.slice(0, -4).forEach(key => store.delete(key));
      };
    });
  } finally {
    db.close();
  }
}

export async function loadScorecard(id: string) {
  try { return await access(id); }
  catch { console.warn("Saved scorecards are unavailable."); return null; }
}

export async function saveScorecard(saved: SavedScorecard) {
  if (!valid(saved, saved.match.id)) return false;
  try { return await access(saved.match.id, saved) === saved; }
  catch { console.warn("Unable to save the offline scorecard."); return false; }
}
