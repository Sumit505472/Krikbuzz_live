export interface ConnectionMetadata {
  matchId: string;
  since: number;
  lastSentSeq: number;
}

export interface HubOptions {
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
  shutdownTimeoutMs?: number;
}
