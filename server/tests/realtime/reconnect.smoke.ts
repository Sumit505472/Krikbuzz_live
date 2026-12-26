import "../setup.js";
import { closeSummaryQueue } from "../../src/queue/summary.queue.js";
import { closeCommentaryQueue } from "../../src/queue/commentary.queue.js";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import type { WebSocket } from "ws";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/config/prisma.js";
import { closePublisher, connectPublisher, publishCommittedDelivery } from "../../src/realtime/publisher.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { readReplayBatch } from "../../src/websocket/replay.js";
import { createSimulatorFixture, deleteSimulatorFixture } from "../simulator/fixture.js";
import { barrier, startTestHub, type TestHub } from "../websocket/fixture.js";

const CLIENTS = 50;
const RECONNECTS = 20;
const TOTAL = 30;

interface Fan {
  socket?: WebSocket;
  seen: Set<number>;
  cursor: number;
  highest: number;
  replayStarted?: number;
  replayMs?: number;
}

function summarize(samples: number[]) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const round = (n: number) => Number(n.toFixed(2));
  const percentile = (p: number) => round(sorted[Math.ceil(p * sorted.length) - 1]);
  return {
    samples: sorted.length,
    average: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
    p95: percentile(0.95),
    p99: percentile(0.99),
    maximum: percentile(1),
  };
}

async function until(ready: () => boolean, phase: string) {
  const deadline = performance.now() + 7_500;
  while (!ready()) {
    if (performance.now() > deadline) throw new Error(`Timed out during ${phase}`);
    await delay(5);
  }
}

async function run() {
  if (env.NODE_ENV !== "test" || env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
    throw new Error("An isolated test database is required");
  }
  const match = await createSimulatorFixture();
  const { matchId } = match;
  const fans: Fan[] = Array.from({ length: CLIENTS }, () => ({
    seen: new Set<number>(), cursor: 0, highest: 0,
  }));
  const returning = fans.slice(0, RECONNECTS);
  const continuous = fans.slice(RECONNECTS);
  const published = new Map<number, number>();
  const liveMs: number[] = [];
  const continuousMs: number[] = [];
  const gate = barrier();
  let api: TestHub | undefined;
  let duplicates = 0;
  let outOfOrder = 0;
  let errors = 0;
  let invalid = 0;
  let overlap = 0;
  let gateStarted = 0;
  let gateMs = 0;

  async function connect(fan: Fan) {
    const since = fan.cursor;
    try {
      const socket = await api!.connect(`/ws?matchId=${matchId}&since=${since}`, undefined, (ball) => {
        const now = performance.now();
        const start = published.get(ball.seq);
        if (ball.matchId !== matchId || ball.type !== "ball" || start === undefined) {
          invalid++;
          return;
        }
        if (fan.seen.has(ball.seq)) {
          duplicates++;
          return;
        }
        if (ball.seq < fan.highest) outOfOrder++;
        fan.highest = Math.max(fan.highest, ball.seq);
        fan.seen.add(ball.seq);
        while (fan.seen.has(fan.cursor + 1)) fan.cursor++;

        if (since === 10 && ball.seq <= 20) {
          if (fan.cursor === 20) fan.replayMs = now - fan.replayStarted!;
          return;
        }
        liveMs.push(now - start);
        if (continuous.includes(fan)) continuousMs.push(now - start);
      });
      if (since === 10) fan.replayStarted = performance.now();
      fan.socket = socket;
      socket.on("error", () => { errors++; });
      socket.once("close", () => {
        if (fan.socket === socket) errors++;
      });
    } catch (error) {
      errors++;
      throw error;
    }
  }

  async function generate(through: number) {
    while (published.size < through) {
      const { event } = await simulateNextDelivery(matchId);
      if (event.seq !== published.size + 1) throw new Error("Unexpected sequence");
      published.set(event.seq, performance.now());
      await publishCommittedDelivery(event);
    }
  }

  try {
    api = await startTestHub({
      async readBatch(id, after, through) {
        const page = await readReplayBatch(id, after, through);
        // Force a real publication during replay even on a fast local database.
        if (after === 10 && through === 20) {
          gateStarted ||= performance.now();
          await gate.wait;
        }
        return page;
      },
    });
    const { hub } = api;
    await connectPublisher();
    await Promise.all(fans.map(connect));
    await until(() => [...hub.clients].every((ws) => hub.rooms.getMetadata(ws)?.mode === "LIVE"), "joins");
    await generate(10);
    await until(() => fans.every((fan) => fan.cursor === 10), "initial deliveries");

    await Promise.all(returning.map(async (fan) => {
      const socket = fan.socket!;
      fan.socket = undefined;
      const closed = once(socket, "close");
      socket.close();
      await closed;
    }));
    await until(() => hub.rooms.getConnectionCount(matchId) === continuous.length, "disconnect");
    await generate(20);
    await until(() => continuous.every((fan) => fan.cursor === 20), "continuous fan-out");
    await Promise.all(returning.map(connect));
    await until(() => gateStarted > 0, "historical read");
    await generate(21);
    await until(() => {
      overlap = [...hub.clients].filter((ws) => hub.rooms.getMetadata(ws)?.pending.has(21)).length;
      return overlap > 0 && continuous.every((fan) => fan.cursor === 21);
    }, "live delivery during replay");
    gateMs = performance.now() - gateStarted;
    gate.release();
    await generate(30);
    await until(() => fans.every((fan) => fan.cursor === TOTAL), "complete sequences");

    // Observe multiple real reconciliation ticks with all 50 sockets connected.
    const stats = hub.reconciliationStats;
    const initial = { ...stats };
    await until(() => stats.rows >= initial.rows + 3, "reconciliation sample");
    const queries = stats.queries - initial.queries;
    const unique = fans.reduce((n, fan) => n + fan.seen.size, 0);
    const missing = CLIENTS * TOTAL - unique;
    const replayMs = returning.flatMap((fan) => fan.replayMs === undefined ? [] : [fan.replayMs]);
    console.log(JSON.stringify({
      expectedObservations: CLIENTS * TOTAL, receivedUnique: unique, missing, duplicates,
      outOfOrder, invalid, connectionErrors: errors,
      reconnects: replayMs.length, reconnectSuccessPercent: 100 * replayMs.length / RECONNECTS,
      fansBufferingBall21: overlap,
      replayCompletionMs: summarize(replayMs),
      controlledOverlapMs: Number(gateMs.toFixed(2)),
      liveLatencyMs: summarize(liveMs),
      continuousClientLatencyMs: summarize(continuousMs),
      reconciliation: {
        intervalMs: env.WS_RECONCILE_INTERVAL_MS, clients: hub.rooms.getConnectionCount(matchId),
        queries, rows: stats.rows - initial.rows, errors: stats.errors,
        meanQueryMs: Number(((stats.elapsedMs - initial.elapsedMs) / queries).toFixed(2)),
      },
    }, null, 2));
    if (missing || duplicates || outOfOrder || errors || invalid || stats.errors ||
        replayMs.length !== RECONNECTS || liveMs.length !== 1300 ||
        continuousMs.length !== 900 || liveMs.some((ms) => ms >= 1_000)) {
      process.exitCode = 1;
    }
  } finally {
    gate.release();
    for (const fan of fans) {
      fan.socket?.close();
      fan.socket = undefined;
    }
    try {
      await Promise.all([api?.close(), closePublisher()]);
    } finally {
      await deleteSimulatorFixture(match);
    }
  }
}

try {
  await run();
} finally {
  await Promise.all([closeCommentaryQueue(), closeSummaryQueue(), prisma.$disconnect()]);
}
