import { env } from "../config/env.js";

export function matchChannel(matchId: string): string {
  return `${env.REDIS_CHANNEL_PREFIX}:match:${matchId}`;
}

export const matchPattern = matchChannel("*");

// Keep reconnecting after a prolonged outage, with a bounded delay.
export const reconnectDelay = (attempt: number): number =>
  Math.min(attempt * 250, 5_000);
