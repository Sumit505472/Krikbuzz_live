import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { createReconciliation } from "../realtime/reconciliation.js";
import { subscribeToDeliveries } from "../realtime/subscriber.js";
import { withTimeout } from "../utils/withTimeout.js";
import { matchIdParamsSchema, replayQuerySchema } from "../validators/match.validator.js";
import { startHeartbeat } from "./heartbeat.js";
import { MatchRooms } from "./rooms.js";
import type { HubOptions } from "./types.js";

function parseQuery(query: string) {
  const params = new URLSearchParams(query);
  if (params.size !== query.split("&").length ||
      params.getAll("matchId").length !== 1 || params.getAll("since").length > 1) {
    return;
  }

  const matchId = params.get("matchId");
  const match = matchIdParamsSchema.safeParse({ id: matchId });
  if (!match.success || !/^[\w.-]+$/.test(match.data.id) || match.data.id !== matchId) {
    return;
  }
  params.delete("matchId");
  const replay = replayQuerySchema.safeParse(Object.fromEntries(params));
  if (!replay.success) return;
  return { matchId, since: replay.data.since ?? 0 };
}

function rejectUpgrade(socket: Duplex, status: number): void {
  if (socket.destroyed) return;
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    () => socket.destroy(),
  );
}

export async function attachWebSocketHub(server: Server, options: HubOptions = {}) {
  const rooms = new MatchRooms(options);
  const reconciliation = createReconciliation(
    rooms, options.reconcileIntervalMs ?? env.WS_RECONCILE_INTERVAL_MS,
  );
  const subscriber = await subscribeToDeliveries(
    (event) => rooms.broadcastToMatch(event),
    reconciliation.onResubscribed,
    (event) => rooms.broadcastLeaderboard(event),
    (event) => rooms.broadcastChat(event),
    (event) => rooms.broadcastCommentary(event),
    (event) => rooms.broadcastSummary(event),
  );
  reconciliation.start();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const stopHeartbeat = startHeartbeat(
    wss.clients, options.heartbeatIntervalMs ?? env.WS_HEARTBEAT_INTERVAL_MS,
  );
  const pending = new Set<Duplex>();
  let closing = false;

  async function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = request.url ?? "";
    const path = url.split("?", 1)[0];
    if (path !== "/ws") return rejectUpgrade(socket, 404);
    // Native clients may omit Origin. Browsers must come from the configured UI.
    if (request.headers.origin !== undefined && request.headers.origin !== new URL(env.CLIENT_URL).origin) {
      return rejectUpgrade(socket, 403);
    }
    const query = parseQuery(url.slice(path.length + 1));
    if (!query || request.headers.upgrade?.toLowerCase() !== "websocket") {
      return rejectUpgrade(socket, 400);
    }
    if (closing || !subscriber.isReady()) return rejectUpgrade(socket, 503);

    const match = await withTimeout(
      prisma.match.findUnique({ where: { id: query.matchId }, select: { id: true } }),
      5_000,
      "Match lookup timed out",
    );
    if (socket.destroyed) return;
    if (!match) return rejectUpgrade(socket, 404);
    if (closing || !subscriber.isReady()) return rejectUpgrade(socket, 503);

    wss.handleUpgrade(request, socket, head, (client) => {
      client.on("error", (error) => {
        console.warn(`[WS] Socket error (${error.name})`);
        client.terminate();
      });
      rooms.joinRoom(query.matchId, client, query.since);
    });
  }

  function handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    pending.add(socket);
    socket.once("error", () => socket.destroy());
    void upgrade(request, socket, head)
      .catch(() => {
        console.error("[WS] Upgrade failed");
        rejectUpgrade(socket, 503);
      })
      .finally(() => pending.delete(socket));
  }

  server.on("upgrade", handleUpgrade);

  async function shutdown() {
    closing = true;
    server.off("upgrade", handleUpgrade);
    stopHeartbeat();
    reconciliation.stop();
    for (const socket of pending) socket.destroy();

    const closed = new Promise<void>((resolve) => wss.close(() => resolve()));
    const timer = setTimeout(() => {
      for (const client of wss.clients) client.terminate();
    }, options.shutdownTimeoutMs ?? 2_000);

    for (const client of wss.clients) {
      rooms.leaveRoom(client);
      client.close(1001, "Server shutting down");
    }
    await closed;
    clearTimeout(timer);
    await subscriber.close();
  }

  let closePromise: Promise<void> | undefined;
  return {
    rooms,
    reconciliationStats: reconciliation.stats,
    clients: wss.clients,
    close: () => (closePromise ??= shutdown()),
  };
}

export type WebSocketHub = Awaited<ReturnType<typeof attachWebSocketHub>>;
