import { z } from "zod";
import { createRedisClient, disconnectRedis } from "../config/redis.js";
import { ExtraType } from "../generated/prisma/enums.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import { LIVE_LEADERBOARD_SIZE, type LeaderboardUpdate } from "../services/leaderboard.service.js";
import { withTimeout } from "../utils/withTimeout.js";
import { chatEventSchema, type ChatEvent } from "../validators/chat.validator.js";
import { matchChannel, matchPattern, reconnectDelay } from "./channels.js";

const player = z.strictObject({ id: z.string().min(1), name: z.string().min(1) });
const count = z.int().nonnegative();
const ballSchema = z.strictObject({
  type: z.literal("ball"),
  matchId: z.string().min(1),
  matchRunId: z.string().min(1),
  seq: z.int().positive(),
  innings: z.literal([1, 2]),
  over: z.int().positive(),
  deliveryNumber: z.int().positive(),
  batter: player,
  nonStriker: player,
  bowler: player,
  batterRuns: count,
  extraRuns: count,
  extraType: z.enum(ExtraType).nullable(),
  totalRuns: count,
  isLegal: z.boolean(),
  isWicket: z.boolean(),
  dismissedPlayer: player.nullable(),
  score: z.strictObject({
    totalRuns: count,
    wickets: count.max(10),
    legalBalls: count,
    overs: z.string().regex(/^\d+\.[0-5]$/),
    runRate: z.number().nonnegative(),
  }),
  commentary: z.string().nullable(),
  commentaryStatus: z.enum(["PENDING", "GENERATING", "GENERATED", "FAILED"]),
  commentarySource: z.enum(["DETERMINISTIC", "AI"]),
  commentaryModel: z.string().nullable(),
  timestamp: z.iso.datetime(),
}) satisfies z.ZodType<SerializedDelivery>;

const leaderboardSchema = z.strictObject({
  type: z.literal("leaderboard_update"),
  matchId: z.string().min(1),
  matchRunId: z.string().min(1),
  throughSeq: z.int().positive(),
  leaderboard: z.array(z.strictObject({
    rank: z.int().positive().max(LIVE_LEADERBOARD_SIZE),
    userId: z.string().min(1),
    name: z.string().min(1),
    totalPoints: count,
    correctPredictions: count,
    adjacentPredictions: count,
    totalPredictions: z.int().positive(),
    accuracy: z.number().min(0).max(100),
  })).max(LIVE_LEADERBOARD_SIZE),
}) satisfies z.ZodType<LeaderboardUpdate>;

export const commentaryUpdateSchema = z.strictObject({
  type: z.literal("commentary_update"),
  matchId: z.string().min(1),
  matchRunId: z.string().min(1),
  seq: z.int().positive(),
  commentary: z.string().trim().min(1).max(500),
  source: z.enum(["AI", "DETERMINISTIC"]),
});
export type CommentaryUpdate = z.infer<typeof commentaryUpdateSchema>;
export const summaryUpdateSchema = z.strictObject({
  type: z.literal("summary_update"),
  matchId: z.string().min(1),
  summaryId: z.string().min(1),
  summaryType: z.enum(["INNINGS_1", "INNINGS_2", "MATCH"]),
  source: z.enum(["AI", "DETERMINISTIC"]),
  status: z.enum(["COMPLETED", "FAILED"]),
});
export type SummaryUpdate = z.infer<typeof summaryUpdateSchema>;
const matchEventSchema = z.discriminatedUnion("type", [
  ballSchema,
  leaderboardSchema,
  chatEventSchema,
  commentaryUpdateSchema,
  summaryUpdateSchema,
]);

export async function subscribeToDeliveries(
  onDelivery: (event: SerializedDelivery) => void,
  onResubscribed?: () => void,
  onLeaderboard?: (event: LeaderboardUpdate) => void,
  onChat?: (event: ChatEvent) => void,
  onCommentary?: (event: CommentaryUpdate) => void,
  onSummary?: (event: SummaryUpdate) => void,
) {
  const client = createRedisClient({
    retryStrategy: reconnectDelay,
    autoResubscribe: false,
    autoResendUnfulfilledCommands: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
  });
  let subscribed = false;
  let closing = false;

  client.on("pmessage", (_pattern, channel, message) => {
    let data: unknown;
    try {
      data = JSON.parse(message);
    } catch {
      console.warn("[REALTIME] Dropped invalid JSON");
      return;
    }
    const parsed = matchEventSchema.safeParse(data);
    if (!parsed.success || channel !== matchChannel(parsed.data.matchId)) {
      console.warn("[REALTIME] Dropped invalid match event or channel mismatch");
      return;
    }
    if (parsed.data.type === "ball") onDelivery(parsed.data);
    else if (parsed.data.type === "leaderboard_update") onLeaderboard?.(parsed.data);
    else if (parsed.data.type === "chat_message") onChat?.(parsed.data);
    else if (parsed.data.type === "commentary_update") onCommentary?.(parsed.data);
    else onSummary?.(parsed.data);
  });

  const subscribe = async () => {
    await client.psubscribe(matchPattern);
    subscribed = true;
  };

  try {
    await withTimeout(client.connect(), 5_000, "Subscriber connection timed out");
    await subscribe();
  } catch (error) {
    client.disconnect();
    throw error;
  }

  // Explicitly wait for a new PSUBSCRIBE acknowledgement on every reconnect.
  client.on("close", () => { subscribed = false; });
  client.on("ready", () => {
    if (closing) return;
    void subscribe().then(() => {
      if (!closing) onResubscribed?.();
    }).catch(() => {
      console.error("[REALTIME] Redis resubscription failed");
      if (!closing) client.disconnect(true);
    });
  });

  return {
    isReady: () => !closing && subscribed && client.status === "ready",
    async close() {
      closing = true;
      try {
        if (client.status === "ready" && subscribed) {
          await client.punsubscribe(matchPattern);
        }
      } finally {
        await disconnectRedis(client);
      }
    },
  };
}
