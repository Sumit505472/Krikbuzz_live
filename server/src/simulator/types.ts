import type { DeliveryOutcome } from "../cricket/types.js";
import type { RandomSource } from "../cricket/generator.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";

export interface SimulateNextDeliveryOptions {
  /** Internal deterministic test seam; do not expose this as HTTP input. */
  delivery?: DeliveryOutcome;
  rng?: RandomSource;
}

export interface DeliveryPlayer {
  id: string;
  name: string;
}

export interface PersistedDelivery {
  outcome: DeliveryOutcome;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissedPlayerId: string | null;
}

export interface DeliveryScoreboard {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
}

export interface SimulatedDeliveryResult {
  event: SerializedDelivery;
  type: "ball";
  matchId: string;
  matchRunId: string;
  seq: number;
  innings: number;
  over: number;
  deliveryNumber: number;
  batter: DeliveryPlayer;
  nonStriker: DeliveryPlayer;
  bowler: DeliveryPlayer;
  delivery: PersistedDelivery;
  scoreboard: DeliveryScoreboard;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  completedOverRuns?: number;
}
