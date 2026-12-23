import type { readReplayBatch } from "./replay.js";

export interface BallFrame {
  seq: number;
  matchRunId: string;
  payload: string;
  bytes: number;
}

export interface LeaderboardFrame {
  throughSeq: number;
  matchRunId: string;
  payload: string;
}

export interface ConnectionMetadata {
  matchId: string;
  since: number;
  lastSentSeq: number;
  mode: "REPLAYING" | "LIVE" | "CLOSED";
  pending: ReadonlyMap<number, BallFrame>;
  pendingBytes: number;
}

export interface ReplayLimits {
  batchSize: number;
  maxPendingEvents: number;
  maxPendingBytes: number;
  maxBufferedBytes: number;
  backpressureTimeoutMs: number;
}

export interface HubOptions extends Partial<ReplayLimits> {
  heartbeatIntervalMs?: number;
  shutdownTimeoutMs?: number;
  reconcileIntervalMs?: number;
  readBatch?: typeof readReplayBatch;
}
