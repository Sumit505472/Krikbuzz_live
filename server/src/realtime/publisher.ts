import { createRedisClient, disconnectRedis } from "../config/redis.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import { withTimeout } from "../utils/withTimeout.js";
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

export const closePublisher = () => disconnectRedis(publisher);
