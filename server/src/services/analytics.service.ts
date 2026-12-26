import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { redisClient } from "../config/redis.js";
import { AppError } from "../utils/AppError.js";
import { calculateAnalytics } from "./matchAnalytics.js";

const MAX_DELIVERIES = 2_000;
const CACHE_SECONDS = 30;

async function readVersion(matchId: string) {
  const match = await prisma.$transaction(
    (tx) => tx.match.findUnique({
      where: { id: matchId },
      select: {
        currentSeq: true, oversPerInnings: true, status: true,
        matchRuns: {
          orderBy: { runNumber: "desc" }, take: 1,
          select: {
            id: true, status: true,
            innings: {
              orderBy: { inningsNumber: "asc" }, take: 2,
              select: {
                inningsNumber: true, target: true, totalRuns: true, legalBalls: true, wickets: true,
                battingTeam: { select: { id: true, name: true, abbreviation: true } },
              },
            },
          },
        },
      },
    }),
    { isolationLevel: "RepeatableRead" },
  );
  if (!match) throw new AppError("Match not found", 404);
  const run = match.matchRuns[0];
  const status = match.status === "ABANDONED" ? match.status : run?.status ?? match.status;
  return {
    matchId, matchRunId: run?.id ?? null, asOfSequence: match.currentSeq,
    status: status.toLowerCase(), maxOvers: match.oversPerInnings, innings: run?.innings ?? [],
  };
}

type Version = Awaited<ReturnType<typeof readVersion>>;

async function buildAnalytics({ innings, maxOvers, ...version }: Version) {
  const { matchId, matchRunId, asOfSequence } = version;
  if (innings.some((item, index) => item.inningsNumber !== index + 1)) {
    throw new AppError("Incomplete analytics innings history", 409);
  }
  // Scored delivery fields are immutable. Pin both the run and sequence so a new
  // ball or simulator rollover during a cache miss cannot leak into this snapshot.
  const balls = !matchRunId ? [] : await prisma.ball.findMany({
    where: { matchId, seq: { lte: asOfSequence }, over: { innings: { matchRunId } } },
    orderBy: { seq: "asc" }, take: MAX_DELIVERIES + 1,
    select: {
      seq: true, deliveryNumber: true, batterRuns: true, extraRuns: true,
      isLegal: true, isWicket: true, scoreAfter: true, wicketsAfter: true, legalBallsAfter: true,
      batter: { select: { name: true } }, nonStriker: { select: { name: true } },
      over: { select: { overNumber: true, innings: { select: { inningsNumber: true } } } },
    },
  });
  if (balls.length > MAX_DELIVERIES) throw new AppError("Analytics delivery limit exceeded", 422);
  const analytics = calculateAnalytics(innings, balls, maxOvers);
  if (version.status === "abandoned") analytics.probability = null;
  return { ...version, ...analytics };
}

type Analytics = Awaited<ReturnType<typeof buildAnalytics>>;

export async function getMatchAnalytics(matchId: string): Promise<Analytics> {
  const version = await readVersion(matchId);
  const { matchRunId, asOfSequence, status } = version;
  const key = `${env.REDIS_CHANNEL_PREFIX}:analytics:v1:${matchId}:${matchRunId}:${asOfSequence}:${status}`;
  try {
    const value = await redisClient.get(key);
    if (value) {
      const cached: Analytics = JSON.parse(value);
      if (cached.matchId === matchId && cached.matchRunId === matchRunId &&
          cached.asOfSequence === asOfSequence && cached.status === status &&
          Array.isArray(cached.innings) && Array.isArray(cached.probabilityHistory) &&
          Array.isArray(cached.keyEvents)) return cached;
      console.warn("Ignoring mismatched analytics cache entry");
    }
  } catch (error) {
    console.warn("Analytics cache read failed", error instanceof Error ? error.name : "UnknownError");
  }

  const result = await buildAnalytics(version);
  try {
    await redisClient.set(key, JSON.stringify(result), "EX", CACHE_SECONDS);
  } catch (error) {
    console.warn("Analytics cache write failed", error instanceof Error ? error.name : "UnknownError");
  }
  return result;
}
