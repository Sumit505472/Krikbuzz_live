import { once } from "node:events";
import { WebSocket } from "ws";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import { closePublisher, publishCommittedDelivery } from "../../src/realtime/publisher.js";
import { getDeliveryReplay } from "../../src/services/match.service.js";
import { simulateAndPublishDelivery, simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { readReplayBatch } from "../../src/websocket/replay.js";
import type { HubOptions } from "../../src/websocket/types.js";
import {
  completeFirstRunWithHistoricalBall, createSimulatorFixture,
  deleteSimulatorFixture, type SimulatorFixture,
} from "../simulator/fixture.js";
import { barrier, startTestHub, watchMatch, type TestHub } from "./fixture.js";

let match: SimulatorFixture;
let api: TestHub;
let gate: ReturnType<typeof barrier>;

beforeEach(async () => {
  match = await createSimulatorFixture();
  gate = barrier();
});

afterEach(async () => {
  gate.release();
  vi.restoreAllMocks();
  await api?.close();
  await deleteSimulatorFixture(match);
});

afterAll(async () => {
  await Promise.all([closePublisher(), prisma.$disconnect()]);
});

async function start(options: HubOptions = {}) {
  api = await startTestHub({ reconcileIntervalMs: 60_000, ...options });
}

async function pauseFirstPage(options: HubOptions = {}) {
  const entered = barrier();
  await start({
    ...options,
    async readBatch(...args) {
      const page = await readReplayBatch(...args);
      entered.release();
      await gate.wait;
      return page;
    },
  });
  const fan = await watchMatch(api, match.matchId, 0);
  await entered.wait;
  const [serverSocket] = api.hub.clients;
  const state = api.hub.rooms.getMetadata(serverSocket)!;
  expect(state.mode).toBe("REPLAYING");
  return { fan, state, serverSocket };
}

describe("ordered history and reconnect", () => {
  it("announces a racing replay range only for the dashboard subprotocol", async () => {
    await start({ batchSize: 1 });
    await simulateNextDelivery(match.matchId);
    await simulateNextDelivery(match.matchId);
    const address = api.server.address();
    if (!address || typeof address === "string") throw new Error("No test server port");
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=${match.matchId}&since=0`, "krikbuzz.live.v1");
    const frames: unknown[] = [];
    socket.on("message", data => frames.push(JSON.parse(data.toString())));
    await vi.waitFor(() => expect(frames).toHaveLength(3));
    const live = await simulateAndPublishDelivery(match.matchId);
    const { balls } = await getDeliveryReplay(match.matchId, 0);
    await vi.waitFor(() => expect(frames).toEqual([{ type: "replay", throughSeq: 2 }, ...balls]));
    expect(frames.at(-1)).toEqual(live.event);
  });

  it("pages from zero, preserves every REST field and accepts a missing since", async () => {
    const readBatch = vi.fn(readReplayBatch);
    for (let i = 0; i < 5; i++) await simulateNextDelivery(match.matchId);
    await start({ batchSize: 2, readBatch });
    const expected = await getDeliveryReplay(match.matchId, 0);
    const fan = await watchMatch(api, match.matchId, 0);
    await vi.waitFor(() => expect(fan.balls).toEqual(expected.balls));
    expect(readBatch.mock.calls).toEqual([
      [match.matchId, 0, 2], [match.matchId, 2, 4], [match.matchId, 4, 5],
    ]);
    const defaultCursor = await watchMatch(api, match.matchId);
    await vi.waitFor(() => expect(defaultCursor.balls).toEqual(expected.balls));
  });

  it("rejects a safe integer ahead of currentSeq with a clear recovery policy", async () => {
    await start();
    const fan = await watchMatch(api, match.matchId, Number.MAX_SAFE_INTEGER);
    const [code, reason] = await once(fan.socket, "close");
    expect(code).toBe(1008);
    expect(reason.toString()).toContain("since=0");
    expect(fan.balls).toEqual([]);
    await vi.waitFor(() => expect(api.hub.rooms.roomCount).toBe(0));
  });

  it("resumes from the client's processed cursor, even if more balls had been enqueued", async () => {
    await start();
    const a = await watchMatch(api, match.matchId);
    await simulateAndPublishDelivery(match.matchId);
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(a.sequences()).toEqual([1, 2]));
    const closed = once(a.socket, "close");
    a.socket.close();
    await closed;
    await simulateNextDelivery(match.matchId);
    const b = await watchMatch(api, match.matchId, a.balls[0].seq);
    await vi.waitFor(() => expect(b.sequences()).toEqual([2, 3]));
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(b.sequences()).toEqual([2, 3, 4]));
  });

  it("continues the sequence across match runs", async () => {
    await completeFirstRunWithHistoricalBall(match);
    const run = await ensureActiveMatchRun(match.matchId);
    await simulateNextDelivery(match.matchId);
    await start({ batchSize: 1 });
    const fan = await watchMatch(api, match.matchId, 0);
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1, 2]));
    expect(fan.balls.map((ball) => ball.matchRunId)).toEqual([match.matchRunId, run.id]);
  });

  it("independently serves different cursors including the current sequence", async () => {
    for (let i = 0; i < 3; i++) await simulateNextDelivery(match.matchId);
    await start();
    const fans = await Promise.all([0, 1, 2, 3].map((cursor) => watchMatch(api, match.matchId, cursor)));
    await vi.waitFor(() => expect([...api.hub.clients].every(
      (socket) => api.hub.rooms.getMetadata(socket)?.mode === "LIVE",
    )).toBe(true));
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(fans.map((fan) => fan.sequences())).toEqual([
      [1, 2, 3, 4], [2, 3, 4], [3, 4], [4],
    ]));
  });

  it("buffers during history and flush, deduplicates the boundary and keeps a live fan responsive", async () => {
    const { event } = await simulateNextDelivery(match.matchId);
    const { fan, serverSocket, state } = await pauseFirstPage({ batchSize: 1 });
    const live = await watchMatch(api, match.matchId, 1);
    const [, liveSocket] = api.hub.clients;
    await vi.waitFor(() => expect(api.hub.rooms.getMetadata(liveSocket)?.mode).toBe("LIVE"));
    await publishCommittedDelivery(event);
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(state.pending.size).toBe(2));
    expect(fan.balls).toEqual([]);
    await vi.waitFor(() => expect(live.sequences()).toEqual([2]));

    // Block only the first buffered send, after the historical page was sent.
    const flushing = barrier();
    const pressure = vi.spyOn(serverSocket, "bufferedAmount", "get").mockImplementation(() => {
      if (state.lastSentSeq === 1) {
        flushing.release();
        return 1_000_000;
      }
      return 0;
    });
    gate.release();
    await flushing.wait;
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect([...state.pending.keys()]).toEqual([2, 3]));
    await vi.waitFor(() => expect(live.sequences()).toEqual([2, 3]));
    pressure.mockRestore();
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1, 2, 3]));
    expect(state.mode).toBe("LIVE");
    expect(state.pendingBytes).toBe(0);
    expect(state.pending.size).toBe(0);
  });

  it("cancels unfinished replay and clears pending frames when a fan leaves", async () => {
    await simulateNextDelivery(match.matchId);
    const { fan, state } = await pauseFirstPage();
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(state.pendingBytes).toBeGreaterThan(0));
    fan.socket.close();
    await vi.waitFor(() => expect(state.mode).toBe("CLOSED"));
    gate.release();
    expect(state.pendingBytes).toBe(0);
    expect(state.pending.size).toBe(0);
    expect(api.hub.rooms.roomCount).toBe(0);
    expect(state.lastSentSeq).toBe(0);
  });

  it("pauses at the socket watermark and closes a persistently slow replay with a retry reason", async () => {
    await simulateNextDelivery(match.matchId);
    const { fan, serverSocket, state } = await pauseFirstPage({ backpressureTimeoutMs: 50 });
    vi.spyOn(serverSocket, "bufferedAmount", "get").mockReturnValue(1_000_000);
    const closed = once(fan.socket, "close");
    gate.release();
    const [code, reason] = await closed;
    expect(code).toBe(1013);
    expect(reason.toString()).toContain("last processed seq");
    expect(state.lastSentSeq).toBe(0);
  });

  it.each([{ maxPendingEvents: 1 }, { maxPendingBytes: 1 }])(
    "caps the pending buffer with %o and never skips ahead",
    async (limit) => {
      await simulateNextDelivery(match.matchId);
      const { fan, state } = await pauseFirstPage(limit);
      const closed = once(fan.socket, "close");
      await simulateAndPublishDelivery(match.matchId);
      if (limit.maxPendingEvents) await simulateAndPublishDelivery(match.matchId);
      const [code, reason] = await closed;
      expect(code).toBe(1013);
      expect(reason.toString()).toContain("Pending buffer");
      expect(state.pending.size).toBe(0);
      expect(state.pendingBytes).toBe(0);
      expect(state.lastSentSeq).toBe(0);
    },
  );
});
