import { prisma } from "../config/prisma.js";
import type { MatchRooms } from "../websocket/rooms.js";

export function createReconciliation(rooms: MatchRooms, intervalMs: number) {
  const stats = { queries: 0, rows: 0, elapsedMs: 0, errors: 0 };
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let rescan = false;

  async function scan() {
    if (!timer || running) return;
    running = true;
    try {
      do {
        rescan = false;
        const ids = rooms.activeMatchIds();
        if (!ids.length) return;

        const start = performance.now();
        try {
          const matches = await prisma.match.findMany({
            where: { id: { in: ids } },
            select: { id: true, currentSeq: true },
          });
          stats.elapsedMs += performance.now() - start;
          stats.queries++;
          stats.rows += matches.length;
          if (!timer) return;
          for (const match of matches) rooms.reconcile(match.id, match.currentSeq);
        } catch (error) {
          stats.errors++;
          const name = error instanceof Error ? error.name : "UnknownError";
          console.error(`[REALTIME] Reconciliation failed (${name})`);
        }
      } while (timer && rescan);
    } finally {
      running = false;
    }
  }

  return {
    stats,
    start() {
      timer = setInterval(() => void scan(), intervalMs);
      timer.unref();
    },
    onResubscribed() {
      if (running) rescan = true;
      else void scan();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
