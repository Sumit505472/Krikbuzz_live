import type { WebSocket } from "ws";
import { env } from "../config/env.js";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import type { LeaderboardUpdate } from "../services/leaderboard.service.js";
import type { ChatEvent } from "../validators/chat.validator.js";
import { createReplayReader, encodeBall, type ReplayReader } from "./replay.js";
import { DeliverySequence } from "./sequence.js";
import type { ConnectionMetadata, HubOptions, ReplayLimits } from "./types.js";

export class MatchRooms {
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly sequences = new WeakMap<WebSocket, DeliverySequence>();
  private readonly readPage: ReplayReader;
  private readonly limits: ReplayLimits;

  constructor(options: HubOptions) {
    this.limits = {
      batchSize: options.batchSize ?? env.WS_REPLAY_BATCH_SIZE,
      maxPendingEvents: options.maxPendingEvents ?? env.WS_MAX_PENDING_EVENTS,
      maxPendingBytes: options.maxPendingBytes ?? env.WS_MAX_PENDING_BYTES,
      maxBufferedBytes: options.maxBufferedBytes ?? env.WS_MAX_BUFFERED_BYTES,
      backpressureTimeoutMs: options.backpressureTimeoutMs ?? env.WS_BACKPRESSURE_TIMEOUT_MS,
    };
    this.readPage = createReplayReader(this.limits.batchSize, options.readBatch);
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  activeMatchIds(): string[] {
    return [...this.rooms.keys()];
  }

  getConnectionCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  getMetadata(socket: WebSocket): Readonly<ConnectionMetadata> | undefined {
    return this.sequences.get(socket);
  }

  joinRoom(matchId: string, socket: WebSocket, since: number): void {
    const room = this.rooms.get(matchId) ?? new Set<WebSocket>();
    room.add(socket);
    this.rooms.set(matchId, room);
    const sequence = new DeliverySequence(socket, matchId, since, this.limits, this.readPage);
    this.sequences.set(socket, sequence);
    socket.once("close", () => this.leaveRoom(socket));
    sequence.start();
  }

  leaveRoom(socket: WebSocket): void {
    const sequence = this.sequences.get(socket);
    if (!sequence) return;
    sequence.cancel();
    this.sequences.delete(socket);
    const room = this.rooms.get(sequence.matchId);
    room?.delete(socket);
    if (room?.size === 0) this.rooms.delete(sequence.matchId);
  }

  broadcastToMatch(event: SerializedDelivery): void {
    const room = this.rooms.get(event.matchId);
    if (!room || event.type !== "ball") return;

    const frame = encodeBall(event);
    for (const socket of room) this.sequences.get(socket)?.receive(frame);
  }

  broadcastLeaderboard(event: LeaderboardUpdate): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;
    const frame = {
      throughSeq: event.throughSeq, matchRunId: event.matchRunId, payload: JSON.stringify(event),
    };
    for (const socket of room) this.sequences.get(socket)?.receiveLeaderboard(frame);
  }

  broadcastChat(event: ChatEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;
    const payload = JSON.stringify(event);
    const bytes = Buffer.byteLength(payload);
    for (const socket of room) this.sequences.get(socket)?.receiveChat(payload, bytes);
  }

  broadcastCommentary(event: { matchId: string; seq: number }): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;
    const payload = JSON.stringify(event);
    const bytes = Buffer.byteLength(payload);
    for (const socket of room) this.sequences.get(socket)?.receiveCommentary(payload, bytes);
  }

  broadcastSummary(event: { matchId: string }): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;
    const payload = JSON.stringify(event);
    const bytes = Buffer.byteLength(payload);
    for (const socket of room) this.sequences.get(socket)?.receiveSummary(payload, bytes);
  }

  reconcile(matchId: string, currentSeq: number): void {
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const socket of room) this.sequences.get(socket)?.recoverThrough(currentSeq);
  }
}
