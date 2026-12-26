import { z } from "zod";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { generateJson } from "./ai.service.js";
import { getCurrentScorecard } from "./scorecard.service.js";

export interface SummaryNarrative {
  headline: string;
  overview: string;
  keyHighlights: Array<{ title: string; description: string }>;
  turningPoints: Array<{ eventId: string; description: string }>;
  conclusion: string;
}

const narrativeSchema = z.strictObject({
  headline: z.string().trim().min(1).max(160),
  overview: z.string().trim().min(1).max(1200),
  keyHighlights: z.array(z.strictObject({
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(300),
  })).min(1).max(6),
  turningPoints: z.array(z.strictObject({
    eventId: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(300),
  })).max(6),
  conclusion: z.string().trim().min(1).max(600),
});

export async function buildDeterministicSummary(matchId: string, inningsId?: string) {
  const innings = inningsId
    ? await prisma.innings.findUniqueOrThrow({
        where: { id: inningsId, matchId }, select: { inningsNumber: true, matchRunId: true },
      })
    : null;
  const scorecard = await getCurrentScorecard(matchId, innings?.matchRunId);
  const selected = innings
    ? scorecard.innings.find((inning) => inning.inningsNumber === innings.inningsNumber)
    : scorecard.innings.at(-1);

  if (!selected) {
    throw new AppError("No innings data is available for this summary", 404);
  }

  const topBatters = [...selected.batting].sort((a, b) => b.runs - a.runs).slice(0, 3);
  const topBowlers = [...selected.bowling].sort((a, b) =>
    b.wickets - a.wickets || a.economyRate - b.economyRate,
  ).slice(0, 3);
  const wickets = selected.batting.filter((player) => player.dismissalStatus === "out");
  const overs = selected.summary.overs;
  const headline = `${selected.battingTeam.name} finish on ${selected.summary.totalRuns}/${selected.summary.wickets}`;
  const overview = `${selected.battingTeam.name} scored ${selected.summary.totalRuns} runs for ${selected.summary.wickets} wickets in ${overs} overs at a run rate of ${selected.summary.runRate.toFixed(2)}.`;
  const conclusion = selected.summary.target === null
    ? `${selected.bowlingTeam.name} need ${selected.summary.totalRuns + 1} to win.`
    : `The target was ${selected.summary.target} runs.`;

  return {
    headline,
    overview,
    keyHighlights: [
      ...topBatters.slice(0, 2).map((player) => ({
        title: `${player.name} top batter`,
        description: `${player.name} scored ${player.runs} from ${player.ballsFaced} balls, with ${player.fours} fours and ${player.sixes} sixes.`,
      })),
      ...topBowlers.slice(0, 1).map((player) => ({
        title: `${player.name} leading bowler`,
        description: `${player.name} conceded ${player.runsConceded} runs and took ${player.wickets} wicket(s) in ${player.overs}.`,
      })),
    ].slice(0, 3),
    turningPoints: wickets.slice(0, 3).map((player) => ({
      eventId: `dismissal:${player.playerId}`,
      description: `${player.name} was dismissed.`,
    })),
    conclusion,
    statistics: {
      battingTeam: selected.battingTeam,
      bowlingTeam: selected.bowlingTeam,
      inningsNumber: selected.inningsNumber,
      score: selected.summary,
      topBatters,
      topBowlers,
    },
  };
}

export async function buildMatchDeterministicSummary(matchId: string, asOfSequence: number) {
  // Legacy final summaries have no inningsId. The committed final ball
  // identifies the completed run even when the simulator has already looped.
  const run = await prisma.matchRun.findFirstOrThrow({
    where: {
      matchId,
      innings: { some: { overs: { some: { balls: { some: { matchId, seq: asOfSequence } } } } } },
    },
    select: {
      id: true, status: true,
      winner: { select: { id: true, name: true, abbreviation: true } },
    },
  });
  if (run.status !== "COMPLETED") throw new AppError("Summary run is incomplete", 409);
  const scorecard = await getCurrentScorecard(matchId, run.id);

  const first = scorecard.innings[0];
  const second = scorecard.innings[1];
  const winner = run.winner;
  const margin = first && second
    ? winner?.id === first.battingTeam.id
      ? `${first.summary.totalRuns - second.summary.totalRuns} runs`
      : winner?.id === second.battingTeam.id
        ? `${10 - second.summary.wickets} wickets`
        : "Match tied"
    : "Result unavailable";

  return {
    headline: winner ? `${winner.name} win the match by ${margin}` : "Match tied",
    overview: first && second
      ? `${first.battingTeam.name} scored ${first.summary.totalRuns}/${first.summary.wickets}. ${second.battingTeam.name} finished on ${second.summary.totalRuns}/${second.summary.wickets}.`
      : "The complete two-innings match result is not yet available.",
    keyHighlights: [
      ...(first ? [{
        title: `${first.battingTeam.name} innings`,
        description: `${first.summary.totalRuns}/${first.summary.wickets} from ${first.summary.overs} overs.`,
      }] : []),
      ...(second ? [{
        title: `${second.battingTeam.name} chase`,
        description: `${second.summary.totalRuns}/${second.summary.wickets} from ${second.summary.overs} overs.`,
      }] : []),
      { title: "Result", description: winner ? `${winner.name} won by ${margin}.` : "Match tied." },
    ],
    turningPoints: [],
    conclusion: winner
      ? `${winner.name} win by ${margin}.`
      : "The scores finished level.",
    statistics: {
      matchStatus: run.status,
      winner,
      margin,
      innings: scorecard.innings,
    },
  };
}

export async function generateSummaryNarrative(
  context: Record<string, unknown>,
  verifiedEventIds: string[],
): Promise<SummaryNarrative> {
  if (env.AI_SUMMARY_ENABLED !== "true") throw new Error("AI summaries are disabled");
  const result = await generateJson({
    timeoutMs: env.AI_SUMMARY_TIMEOUT_MS,
    systemInstruction: `Explain only the supplied deterministic cricket summary context.
Do not invent scores, wickets, player names, partnerships, events, winning margins or records.
Use eventId only from the supplied verifiedEventIds list. If no verified event is applicable,
return an empty turningPoints array. Output concise factual narrative with exactly three key highlights.`,
    contents: JSON.stringify({ context, verifiedEventIds }),
    responseJsonSchema: {
      type: "object",
      properties: {
        headline: { type: "string", minLength: 1, maxLength: 160 },
        overview: { type: "string", minLength: 1, maxLength: 1200 },
        keyHighlights: { type: "array", minItems: 3, maxItems: 3, items: {
          type: "object",
          properties: {
            title: { type: "string", minLength: 1, maxLength: 80 },
            description: { type: "string", minLength: 1, maxLength: 300 },
          },
          required: ["title", "description"],
          additionalProperties: false,
        } },
        turningPoints: { type: "array", maxItems: 6, items: {
          type: "object",
          properties: {
            eventId: { type: "string", minLength: 1, maxLength: 100 },
            description: { type: "string", minLength: 1, maxLength: 300 },
          },
          required: ["eventId", "description"],
          additionalProperties: false,
        } },
        conclusion: { type: "string", minLength: 1, maxLength: 600 },
      },
      required: ["headline", "overview", "keyHighlights", "turningPoints", "conclusion"],
      additionalProperties: false,
    },
  });
  const parsed = narrativeSchema.parse(result);
  if (parsed.turningPoints.some((point) => !verifiedEventIds.includes(point.eventId))) {
    throw new Error("Gemini referenced an unverified match event");
  }
  return parsed;
}
