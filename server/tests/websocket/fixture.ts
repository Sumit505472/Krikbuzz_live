import { once } from "node:events";
import { createServer } from "node:http";
import { WebSocket, type ClientOptions } from "ws";
import type { SerializedDelivery } from "../../src/services/delivery.serializer.js";
import app from "../../src/app.js";
import { attachWebSocketHub } from "../../src/websocket/hub.js";
import type { HubOptions } from "../../src/websocket/types.js";

export async function startTestHub(options?: HubOptions) {
  const server = createServer(app);
  const hub = await attachWebSocketHub(server, options);
  // The isolated Compose smoke network routes the same tests through Nginx.
  const proxied = process.env.WS_SMOKE_PROXY === "nginx";
  if (proxied) server.listen(5000, "0.0.0.0");
  else server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  const url = proxied ? "ws://smoke-proxy" : `ws://127.0.0.1:${address.port}`;

  return {
    server,
    hub,
    async connect(path: string, options?: ClientOptions, onBall?: (ball: SerializedDelivery) => void) {
      const socket = new WebSocket(url + path, { handshakeTimeout: 5_000, ...options });
      if (onBall) socket.on("message", (data) => onBall(JSON.parse(data.toString())));
      await once(socket, "open");
      return socket;
    },
    async close() {
      const stopped = new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      await Promise.all([hub.close(), stopped]);
    },
  };
}

export type TestHub = Awaited<ReturnType<typeof startTestHub>>;

export async function watchMatch(api: TestHub, matchId: string, since?: number) {
  const balls: SerializedDelivery[] = [];
  const path = `/ws?matchId=${matchId}` + (since === undefined ? "" : `&since=${since}`);
  const socket = await api.connect(path, undefined, (ball) => balls.push(ball));
  return { socket, balls, sequences: () => balls.map((ball) => ball.seq) };
}

export function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

export async function nextEvent(socket: WebSocket): Promise<unknown> {
  const [data] = await once(socket, "message", { signal: AbortSignal.timeout(4_000) });
  return JSON.parse(data.toString());
}
