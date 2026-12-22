import { z } from "zod";
import { createRedisClient, disconnectRedis } from "../config/redis.js";
import { ExtraType } from "../generated/prisma/enums.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import { withTimeout } from "../utils/withTimeout.js";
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
  timestamp: z.iso.datetime(),
}) satisfies z.ZodType<SerializedDelivery>;

export async function subscribeToDeliveries(
  onDelivery: (event: SerializedDelivery) => void,
  onResubscribed?: () => void,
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
    const parsed = ballSchema.safeParse(data);
    if (!parsed.success || channel !== matchChannel(parsed.data.matchId)) {
      console.warn("[REALTIME] Dropped invalid delivery or channel mismatch");
      return;
    }
    onDelivery(parsed.data);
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
