import { once } from "node:events";
import { createServer } from "node:http";
import { WebSocket, type ClientOptions } from "ws";
import app from "../../src/app.js";
import { attachWebSocketHub } from "../../src/websocket/hub.js";
import type { HubOptions } from "../../src/websocket/types.js";

export async function startTestHub(options?: HubOptions) {
  const server = createServer(app);
  const hub = await attachWebSocketHub(server, options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  const url = `ws://127.0.0.1:${address.port}`;

  return {
    server,
    hub,
    async connect(path: string, options?: ClientOptions) {
      const socket = new WebSocket(url + path, { handshakeTimeout: 5_000, ...options });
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

export async function nextEvent(socket: WebSocket): Promise<unknown> {
  const [data] = await once(socket, "message", { signal: AbortSignal.timeout(4_000) });
  return JSON.parse(data.toString());
}
