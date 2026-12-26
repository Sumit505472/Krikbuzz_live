// Select the isolated database and a fresh channel prefix before loading the API.
import "../setup.js";
import { closeSummaryQueue } from "../../src/queue/summary.queue.js";
import { closeCommentaryQueue } from "../../src/queue/commentary.queue.js";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/config/prisma.js";
import { closePublisher, connectPublisher, publishCommittedDelivery } from "../../src/realtime/publisher.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";
import { startTestHub, type TestHub } from "../websocket/fixture.js";

const CLIENTS = 50;
const DELIVERIES = 10;
const EXPECTED = CLIENTS * DELIVERIES;

async function run() {
  if (env.DATABASE_URL !== process.env.TEST_DATABASE_URL || env.NODE_ENV !== "test") {
    throw new Error("Smoke test requires the isolated test environment");
  }

  let match: SimulatorFixture | undefined;
  let api: TestHub | undefined;
  const clients: WebSocket[] = [];
  const published = new Map<number, number>();
  const latencies: number[] = [];
  let received = 0;
  let duplicates = 0;
  let outOfOrder = 0;
  let invalid = 0;
  let errors = 0;

  try {
    match = await createSimulatorFixture();
    const { matchId } = match;
    api = await startTestHub();
    const { connect, hub } = api;
    await connectPublisher();

    await Promise.all(Array.from({ length: CLIENTS }, async () => {
      const socket = await connect(`/ws?matchId=${matchId}&since=0`);
      clients.push(socket);
      const seen = new Set<number>();
      let highest = 0;
      socket.on("error", () => { errors++; });
      socket.on("message", (data) => {
        const arrived = performance.now();
        received++;
        try {
          const ball = JSON.parse(data.toString());
          const start = published.get(ball.seq);
          if (ball.type !== "ball" || ball.matchId !== matchId || start === undefined) {
            invalid++;
            return;
          }
          if (seen.has(ball.seq)) {
            duplicates++;
            return;
          }
          if (ball.seq < highest) outOfOrder++;
          highest = Math.max(highest, ball.seq);
          seen.add(ball.seq);
          latencies.push(arrived - start);
        } catch {
          invalid++;
        }
      });
    }));

    const connected = hub.rooms.getConnectionCount(matchId);
    if (connected !== CLIENTS) throw new Error(`Only ${connected} fans joined`);

    for (let i = 1; i <= DELIVERIES; i++) {
      const { event } = await simulateNextDelivery(matchId);
      if (event.seq !== i) throw new Error("Unexpected committed sequence");
      published.set(event.seq, performance.now());
      await publishCommittedDelivery(event);
    }

    const deadline = performance.now() + 5_000;
    while (latencies.length < EXPECTED && performance.now() < deadline) await delay(20);
    await delay(100); // Count any immediately following duplicates.
    latencies.sort((a, b) => a - b);
    const missing = EXPECTED - latencies.length;
    const percentile = (p: number) => latencies[Math.ceil(latencies.length * p) - 1];
    const max = percentile(1);
    const round = (value: number) => Number(value.toFixed(2));
    console.log(JSON.stringify({
      connectedClients: connected,
      committedDeliveries: published.size,
      expectedEvents: EXPECTED,
      receivedEvents: received,
      missingEvents: missing,
      duplicateEvents: duplicates,
      outOfOrderEvents: outOfOrder,
      invalidEvents: invalid,
      socketErrors: errors,
      latencyMs: latencies.length ? {
        average: round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
        p95: round(percentile(0.95)),
        p99: round(percentile(0.99)),
        maximum: round(max),
      } : null,
    }, null, 2));

    if (missing || duplicates || outOfOrder || invalid || errors || max >= 1_000) {
      process.exitCode = 1;
    }
  } finally {
    for (const socket of clients) socket.close();
    try {
      await Promise.all([api?.close(), closePublisher()]);
    } finally {
      if (match) await deleteSimulatorFixture(match);
    }
  }
}

try {
  await run();
} finally {
  await Promise.all([closeCommentaryQueue(), closeSummaryQueue(), prisma.$disconnect()]);
}
