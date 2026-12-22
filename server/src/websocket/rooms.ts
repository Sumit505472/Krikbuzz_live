import { WebSocket } from "ws";
import type { SerializedDelivery } from "../services/delivery.serializer.js";
import type { ConnectionMetadata } from "./types.js";

export class MatchRooms {
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly metadata = new WeakMap<WebSocket, ConnectionMetadata>();

  constructor(private readonly maxBufferedBytes: number) {}

  get roomCount(): number {
    return this.rooms.size;
  }

  getConnectionCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  getMetadata(socket: WebSocket): Readonly<ConnectionMetadata> | undefined {
    return this.metadata.get(socket);
  }

  joinRoom(matchId: string, socket: WebSocket, since: number): void {
    const room = this.rooms.get(matchId) ?? new Set<WebSocket>();
    room.add(socket);
    this.rooms.set(matchId, room);
    this.metadata.set(socket, { matchId, since, lastSentSeq: 0 });
    socket.once("close", () => this.leaveRoom(matchId, socket));
  }

  private leaveRoom(matchId: string, socket: WebSocket): void {
    const room = this.rooms.get(matchId);
    room?.delete(socket);
    this.metadata.delete(socket);
    if (room?.size === 0) this.rooms.delete(matchId);
  }

  broadcastToMatch(event: SerializedDelivery): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;

    const payload = JSON.stringify(event);
    for (const socket of room) {
      const metadata = this.metadata.get(socket);
      if (socket.readyState !== WebSocket.OPEN || !metadata) continue;
      if (event.seq <= metadata.lastSentSeq) continue;

      // Disconnect instead of skipping a ball and silently leaving a gap.
      if (socket.bufferedAmount >= this.maxBufferedBytes) {
        socket.terminate();
        continue;
      }

      try {
        socket.send(payload, (error) => {
          if (error) socket.terminate();
        });
        metadata.lastSentSeq = event.seq;
      } catch {
        socket.terminate();
      }
    }
  }
}
