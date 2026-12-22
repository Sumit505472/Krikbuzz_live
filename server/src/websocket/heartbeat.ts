import { WebSocket } from "ws";

export function startHeartbeat(clients: Set<WebSocket>, intervalMs: number) {
  const pending = new WeakSet<WebSocket>();
  const timer = setInterval(() => {
    for (const socket of clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (pending.has(socket)) {
        socket.terminate();
        continue;
      }

      pending.add(socket);
      socket.once("pong", () => pending.delete(socket));
      try {
        socket.ping(undefined, false, (error) => {
          if (error) socket.terminate();
        });
      } catch {
        socket.terminate();
      }
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
