import { Redis, type RedisOptions } from "ioredis";
import { env } from "./env.js";

const apiConnectionOptions: RedisOptions = {
  lazyConnect: true,
  connectTimeout: 3_000,
  commandTimeout: 3_000,
  maxRetriesPerRequest: 3,
  retryStrategy: (attempt) => {
    if (attempt > 3) {
      return null;
    }

    return Math.min(attempt * 250, 1_000);
  },
};

export function createRedisClient(options: RedisOptions = {}): Redis {
  const client = new Redis(env.REDIS_URL, {
    ...apiConnectionOptions,
    ...options,
  });

  client.on("error", (error: Error) => {
    console.error(`Redis connection error (${error.name})`);
  });

  return client;
}

export const redisClient = createRedisClient();

export async function connectRedis(): Promise<void> {
  if (redisClient.status === "ready") {
    return;
  }

  if (redisClient.status !== "wait") {
    throw new Error("Redis client is not in a connectable state");
  }

  await redisClient.connect();
}

export async function checkRedisConnection(): Promise<void> {
  const response = await redisClient.ping();

  if (response !== "PONG") {
    throw new Error("Redis returned an unexpected PING response");
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient.status === "end") {
    return;
  }

  if (redisClient.status === "ready") {
    await redisClient.quit();
    return;
  }

  redisClient.disconnect();
}
