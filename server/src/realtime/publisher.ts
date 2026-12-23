import { createRedisClient, disconnectRedis } from "../config/redis.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import { getLeaderboardUpdate } from "../services/leaderboard.service.js";
import { withTimeout } from "../utils/withTimeout.js";
import type { ChatEvent } from "../validators/chat.validator.js";
import { matchChannel, reconnectDelay } from "./channels.js";

const TIMEOUT_MS = 750;

export const publisher = createRedisClient({
  commandTimeout: TIMEOUT_MS,
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  maxRetriesPerRequest: 0,
  retryStrategy: reconnectDelay,
});

let connecting: Promise<void> | undefined;

export async function connectPublisher(): Promise<void> {
  if (publisher.status === "wait" || publisher.status === "end") {
    connecting = withTimeout(
      publisher.connect(), TIMEOUT_MS, "Publisher connection timed out",
    ).finally(() => { connecting = undefined; });
  }
  await connecting;
}

export async function publishCommittedDelivery(event: SerializedDelivery): Promise<void> {
  try {
    await connectPublisher();
    await withTimeout(
      publisher.publish(matchChannel(event.matchId), JSON.stringify(event)),
      TIMEOUT_MS,
      "Delivery publication timed out",
    );
  } catch (error) {
    // An ambiguous Redis result must never cause a second transaction or publish.
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`[REALTIME] Publish failed match=${JSON.stringify(event.matchId)} seq=${event.seq} (${name})`);
  }
}

export async function publishLeaderboardUpdate(matchId: string, matchRunId: string, throughSeq: number) {
  try {
    const event = await getLeaderboardUpdate(matchId, matchRunId, throughSeq);
    await connectPublisher();
    await withTimeout(
      publisher.publish(matchChannel(matchId), JSON.stringify(event)),
      TIMEOUT_MS,
      "Leaderboard publication timed out",
    );
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`[REALTIME] Leaderboard update failed match=${JSON.stringify(matchId)} seq=${throughSeq} (${name})`);
  }
}

export async function publishChatMessage(event: ChatEvent): Promise<void> {
  try {
    await connectPublisher();
    await withTimeout(
      publisher.publish(matchChannel(event.matchId), JSON.stringify(event)),
      TIMEOUT_MS,
      "Chat publication timed out",
    );
  } catch {
    // The row is already committed. A retry could duplicate the notification.
    console.error(`[REALTIME] Chat publication failed messageId=${event.message.id}`);
  }
}

export const closePublisher = () => disconnectRedis(publisher);
