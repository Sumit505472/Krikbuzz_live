import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { redisClient } from "../config/redis.js";
import { AppError } from "../utils/AppError.js";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10_000;

// Scores are Redis microseconds. Only admitted attempts extend the key's TTL.
const slidingWindow = `
  local clock = redis.call('TIME')
  local now = tonumber(clock[1]) * 1000000 + tonumber(clock[2])
  local window = tonumber(ARGV[1]) * 1000
  local maximum = tonumber(ARGV[2])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
  local count = redis.call('ZCARD', KEYS[1])

  if count >= maximum then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    local retryMs = math.ceil((tonumber(oldest[2]) + window - now) / 1000)
    return {0, 0, retryMs}
  end

  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  return {1, maximum - count - 1, 0}
`;

const resultSchema = z.union([
  z.tuple([z.literal(1), z.int().min(0).lt(MAX_ATTEMPTS), z.literal(0)]),
  z.tuple([z.literal(0), z.literal(0), z.int().positive()]),
]);

export async function consumeChatAttempt(userId: string, windowMs = WINDOW_MS) {
  const key = `${env.REDIS_CHANNEL_PREFIX}:ratelimit:chat:${userId}`;
  try {
    const reply = await redisClient.eval(slidingWindow, 1, key, windowMs, MAX_ATTEMPTS, randomUUID());
    const [accepted, remaining, retryMs] = resultSchema.parse(reply);
    return { allowed: accepted === 1, remaining, retryMs };
  } catch {
    throw new AppError("Chat rate limiter temporarily unavailable", 503, "CHAT_RATE_LIMIT_UNAVAILABLE");
  }
}

export const chatRateLimit: RequestHandler = async (request, response, next) => {
  if (!request.user) throw new AppError("Authentication required", 401);
  const result = await consumeChatAttempt(request.user.id);
  response.set("RateLimit-Remaining", String(result.remaining));
  if (!result.allowed) {
    response.set("Retry-After", String(Math.ceil(result.retryMs / 1_000)));
    throw new AppError("Too many chat messages. Please try again later.", 429, "CHAT_RATE_LIMITED");
  }
  next();
};
