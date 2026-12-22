import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import type { SerializedDelivery } from "../../src/services/delivery.serializer.js";
import * as redis from "../../src/config/redis.js";
import { createReconciliation } from "../../src/realtime/reconciliation.js";
import {
  closePublisher, connectPublisher, publishCommittedDelivery, publisher,
} from "../../src/realtime/publisher.js";
import { simulateAndPublishDelivery, simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { readReplayBatch } from "../../src/websocket/replay.js";
import type { HubOptions } from "../../src/websocket/types.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";
import { barrier, startTestHub, watchMatch, type TestHub } from "./fixture.js";

let api: TestHub;
let match: SimulatorFixture;

beforeAll(connectPublisher);
beforeEach(async () => {
  match = await createSimulatorFixture();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await api?.close();
  await deleteSimulatorFixture(match);
});

afterAll(async () => {
  await Promise.all([closePublisher(), prisma.$disconnect()]);
});

async function liveFans(count: number, options: HubOptions = {}) {
  api = await startTestHub({ reconcileIntervalMs: 60_000, ...options });
  const fans = await Promise.all(Array.from({ length: count }, () => watchMatch(api, match.matchId)));
  await vi.waitFor(() => expect(Array.from(api.hub.clients,
    (socket) => api.hub.rooms.getMetadata(socket)?.mode,
  )).toEqual(Array(count).fill("LIVE")));
  return fans;
}

describe("sequence and Redis recovery", () => {
  it("recovers 1 and 2 before 3, ignoring duplicates and late Redis frames", async () => {
    const readBatch = vi.fn(readReplayBatch);
    const [fan] = await liveFans(1, { readBatch });
    const first = await simulateNextDelivery(match.matchId);
    const second = await simulateNextDelivery(match.matchId);
    const third = await simulateNextDelivery(match.matchId);
    for (const result of [third, third, second, first]) await publishCommittedDelivery(result.event);
    await vi.waitFor(() => expect(fan.balls).toEqual([first.event, second.event, third.event]));
    await publishCommittedDelivery(third.event);
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1, 2, 3, 4]));
    expect(readBatch.mock.calls).toEqual([[match.matchId, 0, 2]]);
  });

  it("shares a blocked gap read across fans and serializes overlapping gap events", async () => {
    const gate = barrier();
    const entered = barrier();
    const readBatch = vi.fn(async (...args: Parameters<typeof readReplayBatch>) => {
      entered.release();
      await gate.wait;
      return readReplayBatch(...args);
    });
    const fans = await liveFans(4, { readBatch });
    const deliveries: SerializedDelivery[] = [];
    for (let i = 0; i < 6; i++) deliveries.push((await simulateNextDelivery(match.matchId)).event);
    try {
      await publishCommittedDelivery(deliveries[2]);
      await entered.wait;
      await publishCommittedDelivery(deliveries[5]);
      await publishCommittedDelivery(deliveries[4]);
      await publishCommittedDelivery(deliveries[5]);
      await vi.waitFor(() => expect(Array.from(api.hub.clients,
        (client) => api.hub.rooms.getMetadata(client)?.pending.size,
      )).toEqual([3, 3, 3, 3]));
      expect(readBatch).toHaveBeenCalledTimes(1);
      for (const fan of fans) expect(fan.balls).toEqual([]);
    } finally {
      gate.release();
    }
    await vi.waitFor(() => {
      for (const fan of fans) expect(fan.balls).toEqual(deliveries);
    });
    expect(readBatch).toHaveBeenCalledTimes(2);
  });

  it("repairs an unpublished final delivery in one shared page for a whole room", async () => {
    const readBatch = vi.fn(readReplayBatch);
    const fans = await liveFans(5, { reconcileIntervalMs: 50, readBatch });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(publisher, "publish").mockRejectedValueOnce(new Error("unavailable"));
    const { event } = await simulateAndPublishDelivery(match.matchId);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("seq=1"));
    await vi.waitFor(() => {
      for (const fan of fans) expect(fan.balls).toEqual([event]);
    });
    expect(readBatch).toHaveBeenCalledTimes(1);
    const { queries, rows, errors } = api.hub.reconciliationStats;
    expect(queries).toBeGreaterThan(0);
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(queries);
    expect(errors).toBe(0);
  });

  it("immediately reconciles on Redis resubscription and resumes ordinary live delivery", async () => {
    const create = vi.spyOn(redis, "createRedisClient");
    const [fan] = await liveFans(1);
    const subscriber = create.mock.results[0].value;
    const closed = once(subscriber, "close");
    subscriber.disconnect();
    await closed;
    await simulateAndPublishDelivery(match.matchId);
    expect(fan.balls).toEqual([]);
    await subscriber.connect();
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1]), { timeout: 3_000 });
    expect(api.hub.reconciliationStats.queries).toBe(1);
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1, 2]));
  });

  it("continues polling after a subscriber disconnect even before it reconnects", async () => {
    const create = vi.spyOn(redis, "createRedisClient");
    const [fan] = await liveFans(1, { reconcileIntervalMs: 50 });
    const subscriber = create.mock.results[0].value;
    const closed = once(subscriber, "close");
    subscriber.disconnect();
    await closed;
    await simulateAndPublishDelivery(match.matchId);
    await vi.waitFor(() => expect(fan.sequences()).toEqual([1]));
  });

  it("checks only active matches, merges concurrent scans and skips empty rooms", async () => {
    const fans = await liveFans(2);
    const other = await createSimulatorFixture();
    const loop = createReconciliation(api.hub.rooms, 60_000);
    try {
      const secondRoom = await watchMatch(api, other.matchId);
      loop.start();
      loop.onResubscribed();
      loop.onResubscribed();
      loop.onResubscribed();
      await vi.waitFor(() => expect(loop.stats).toMatchObject({ queries: 2, rows: 4, errors: 0 }));
      secondRoom.socket.close();
      await vi.waitFor(() => expect(api.hub.rooms.roomCount).toBe(1));
      loop.onResubscribed();
      await vi.waitFor(() => expect(loop.stats).toMatchObject({ queries: 3, rows: 5 }));
      for (const fan of fans) fan.socket.close();
      await vi.waitFor(() => expect(api.hub.rooms.roomCount).toBe(0));
      const ids = vi.spyOn(api.hub.rooms, "activeMatchIds");
      loop.onResubscribed();
      expect(ids).toHaveReturnedWith([]);
      loop.stop();
      loop.onResubscribed();
      expect(ids).toHaveBeenCalledTimes(1);
    } finally {
      loop.stop();
      await deleteSimulatorFixture(other);
    }
  });

  it("never advances past missing persisted history", async () => {
    const [fan] = await liveFans(1);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const closed = once(fan.socket, "close");
    const first = await simulateNextDelivery(match.matchId);
    const second = await simulateNextDelivery(match.matchId);
    await prisma.ball.delete({ where: { matchId_seq: { matchId: match.matchId, seq: first.seq } } });
    await publishCommittedDelivery(second.event);
    expect((await closed)[0]).toBe(1013);
    expect(fan.balls).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("after=0"));
  });
});
