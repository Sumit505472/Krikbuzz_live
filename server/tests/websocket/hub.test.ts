import { once } from "node:events";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import type { SerializedDelivery } from "../../src/services/delivery.serializer.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";
import { nextEvent, startTestHub, type TestHub } from "./fixture.js";

let api: TestHub;
let match: SimulatorFixture;
let other: SimulatorFixture;
let event: SerializedDelivery;

beforeAll(async () => {
  match = await createSimulatorFixture();
  other = await createSimulatorFixture();
  event = (await simulateNextDelivery(match.matchId, { delivery: { type: "WICKET" } })).event;
});

beforeEach(async () => {
  api = await startTestHub({
    heartbeatIntervalMs: 200, maxBufferedBytes: 1024, shutdownTimeoutMs: 150,
    backpressureTimeoutMs: 100, reconcileIntervalMs: 60_000,
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await api.close();
});

afterAll(async () => {
  await Promise.all([deleteSimulatorFixture(match), deleteSimulatorFixture(other)]);
  await prisma.$disconnect();
});

describe("native /ws upgrade", () => {
  it("rejects a cross-origin browser upgrade before joining a room", async () => {
    await expect(api.connect(`/ws?matchId=${match.matchId}`, { origin: "https://untrusted.invalid" }))
      .rejects.toThrow("403");
    expect(api.hub.clients.size).toBe(0);
  });

  it("serves HTTP and tracks the default and explicit cursor through replay", async () => {
    await request(api.server).get("/api/health").expect(200, { status: "ok" });
    await api.connect(`/ws?matchId=${match.matchId}`);
    await api.connect(`/ws?matchId=${match.matchId}&since=${event.seq}`);
    const metadata = Array.from(api.hub.clients, (client) => api.hub.rooms.getMetadata(client));
    await vi.waitFor(() => expect(metadata).toMatchObject([
      { matchId: match.matchId, since: 0, lastSentSeq: event.seq, mode: "LIVE" },
      { matchId: match.matchId, since: event.seq, lastSentSeq: event.seq, mode: "LIVE" },
    ]));
  });

  it.each([
    ["/ws", 400],
    ["/ws?since=0", 400],
    ["/ws?matchId=", 400],
    ["/ws?matchId=%20", 400],
    ["/ws?matchId=bad%ZZ", 400],
    ["/ws?matchId=demo&matchId=demo", 400],
    ["/ws?matchId=demo&since=1&since=2", 400],
    ["/ws?matchId=demo&since=", 400],
    ["/ws?matchId=demo&since=1.5", 400],
    ["/ws?matchId=demo&since=-1", 400],
    ["/ws?matchId=demo&since=1e2", 400],
    ["/ws?matchId=demo&since=9007199254740992", 400],
    ["/ws?matchId=demo&other=2", 400],
    ["/another?matchId=demo", 404],
    [`/ws?matchId=${randomUUID()}`, 404],
  ])("rejects %s with HTTP %i", async (path, status) => {
    await expect(api.connect(path)).rejects.toThrow(`Unexpected server response: ${status}`);
    expect(api.hub.rooms.roomCount).toBe(0);
  });

  it("bounds inbound messages and cleans up the offending connection", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = await api.connect(`/ws?matchId=${match.matchId}`);
    const closed = once(client, "close");
    client.send(Buffer.alloc(8193));
    await closed;
    await vi.waitFor(() => expect(api.hub.rooms.roomCount).toBe(0));
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("[WS] Socket error"));
  });
});

describe("local match rooms", () => {
  it("isolates matches, fans out once, and deletes rooms after disconnection", async () => {
    const a = await api.connect(`/ws?matchId=${match.matchId}&since=${event.seq}`);
    const b = await api.connect(`/ws?matchId=${match.matchId}&since=${event.seq}`);
    const c = await api.connect(`/ws?matchId=${other.matchId}`);
    const rooms = api.hub.rooms;
    expect(rooms.roomCount).toBe(2);
    expect(rooms.getConnectionCount(match.matchId)).toBe(2);

    const received = Promise.all([nextEvent(a), nextEvent(b), nextEvent(c)]);
    event = (await simulateNextDelivery(match.matchId)).event;
    const otherEvent = (await simulateNextDelivery(other.matchId)).event;
    rooms.broadcastToMatch(event);
    rooms.broadcastToMatch(otherEvent);
    expect(await received).toEqual([event, event, otherEvent]);

    a.close();
    await vi.waitFor(() => expect(rooms.getConnectionCount(match.matchId)).toBe(1));
    b.close();
    await vi.waitFor(() => expect(rooms.roomCount).toBe(1));
    c.close();
    await vi.waitFor(() => expect(rooms.roomCount).toBe(0));
  });

  it("isolates a buffered connection and a throwing send from healthy fans", async () => {
    const path = `/ws?matchId=${match.matchId}&since=${event.seq}`;
    const slow = await api.connect(path);
    const failed = await api.connect(path);
    const healthy = await api.connect(path);
    const [slowSocket, failedSocket] = api.hub.clients;
    // Force deterministic transport conditions on real server sockets.
    vi.spyOn(slowSocket, "bufferedAmount", "get").mockReturnValue(1024);
    vi.spyOn(failedSocket, "send").mockImplementation(() => { throw new Error("write failed"); });
    const closed = Promise.all([once(slow, "close"), once(failed, "close")]);
    const message = nextEvent(healthy);
    event = (await simulateNextDelivery(match.matchId)).event;
    api.hub.rooms.broadcastToMatch(event);
    expect(await message).toEqual(event);
    await closed;
    await vi.waitFor(() => expect(api.hub.rooms.getConnectionCount(match.matchId)).toBe(1));
  });

  it("removes a missing pong while a responsive fan stays connected", async () => {
    const path = `/ws?matchId=${match.matchId}&since=${event.seq}`;
    const alive = await api.connect(path);
    const dead = await api.connect(path, { autoPong: false });
    await once(dead, "close", { signal: AbortSignal.timeout(2500) });
    await vi.waitFor(() => expect(api.hub.rooms.getConnectionCount(match.matchId)).toBe(1));
    const message = nextEvent(alive);
    event = (await simulateNextDelivery(match.matchId)).event;
    api.hub.rooms.broadcastToMatch(event);
    expect(await message).toEqual(event);
  });

  it("drains cleanly, forces stalled sockets closed and detaches the upgrade listener", async () => {
    const path = `/ws?matchId=${match.matchId}&since=${event.seq}`;
    const normal = await api.connect(path);
    const stalled = await api.connect(path);
    stalled.pause();
    const closed = once(normal, "close");
    try {
      await Promise.all([api.hub.close(), api.hub.close()]);
      expect((await closed)[0]).toBe(1001);
      expect(api.hub.rooms.roomCount).toBe(0);
      expect(api.hub.clients.size).toBe(0);
      expect(api.server.listenerCount("upgrade")).toBe(0);
      await expect(api.connect(path)).rejects.toThrow();
    } finally {
      stalled.resume();
      stalled.terminate();
    }
  });
});
