import { once } from "node:events";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import * as generator from "../../src/cricket/generator.js";
import { matchChannel } from "../../src/realtime/channels.js";
import { closePublisher, connectPublisher, publisher } from "../../src/realtime/publisher.js";
import { getLeaderboardUpdate, type LeaderboardUpdate } from "../../src/services/leaderboard.service.js";
import type { SerializedDelivery } from "../../src/services/delivery.serializer.js";
import { simulateAndPublishDelivery } from "../../src/simulator/delivery.service.js";
import { readReplayBatch } from "../../src/websocket/replay.js";
import { barrier, startTestHub, type TestHub } from "../websocket/fixture.js";
import { dot, predictionFixture } from "./fixture.js";

type Event = SerializedDelivery | LeaderboardUpdate;
let api: TestHub | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await api?.close();
  api = undefined;
});
afterAll(closePublisher);

describe("leaderboard notifications", () => {
  it("publishes the committed admin ball first, then the top 20 to the right room", async () => {
    const f = await predictionFixture(2, 22);
    const other = await predictionFixture();
    await prisma.prediction.createMany({ data: f.fans.slice(1).map((fan) => ({
      userId: fan.id, overId: f.overId, bucket: "RUNS_0_TO_5" as const,
    })) });
    await prisma.user.update({ where: { id: f.fans[0].id }, data: { role: "ADMIN" } });
    await f.play(5);
    api = await startTestHub({ reconcileIntervalMs: 60_000 });
    const socket = await api.connect(`/ws?matchId=${f.matchId}&since=5`);
    const outsider = await api.connect(`/ws?matchId=${other.matchId}`);
    const received: Event[] = [];
    const unexpected = vi.fn();
    socket.on("message", (data) => received.push(JSON.parse(data.toString())));
    outsider.on("message", unexpected);
    await connectPublisher();
    const publish = publisher.publish.bind(publisher);
    const committed: number[] = [];
    const spy = vi.spyOn(publisher, "publish").mockImplementation(async (channel, message) => {
      committed.push(await prisma.prediction.count({ where: { overId: f.overId, points: 10 } }));
      return publish(channel, message);
    });
    vi.spyOn(generator, "generateDelivery").mockReturnValue(dot);
    const response = await request(api.server).post(f.url + "/simulate").set("Authorization", f.auth()).send({}).expect(200);
    await vi.waitFor(() => expect(received).toHaveLength(2));
    const board = await request(api.server).get(f.url + "/leaderboard").expect(200);
    expect(board.body.leaderboard).toHaveLength(21);
    expect(committed).toEqual([21, 21]);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(received).toEqual([response.body, {
      type: "leaderboard_update", matchId: f.matchId, matchRunId: f.matchRunId,
      throughSeq: 6, leaderboard: board.body.leaderboard.slice(0, 20),
    }]);
    expect(unexpected).not.toHaveBeenCalled();
    const [client] = api.hub.clients;
    expect(api.hub.rooms.getMetadata(client)).toMatchObject({ lastSentSeq: 6, mode: "LIVE", pendingBytes: 0 });
  });

  it("keeps a simulator settlement separate from paused replay, drops stale and invalid updates", async () => {
    const f = await predictionFixture(2);
    await f.predict("6-10");
    await f.play(5);
    const gate = barrier();
    const entered = barrier();
    const readBatch = vi.fn(async (...args: Parameters<typeof readReplayBatch>) => {
      const page = await readReplayBatch(...args);
      entered.release();
      await gate.wait;
      return page;
    });
    api = await startTestHub({ readBatch, reconcileIntervalMs: 60_000 });
    const socket = await api.connect(`/ws?matchId=${f.matchId}&since=0`);
    const received: Event[] = [];
    socket.on("message", (data) => received.push(JSON.parse(data.toString())));
    const [serverSocket] = api.hub.clients;
    const state = api.hub.rooms.getMetadata(serverSocket)!;
    const broadcast = vi.spyOn(api.hub.rooms, "broadcastLeaderboard");
    try {
      await entered.wait;
      await simulateAndPublishDelivery(f.matchId, { delivery: dot });
      await vi.waitFor(() => expect(broadcast).toHaveBeenCalledOnce());
      expect(received).toEqual([]);
      expect(state.lastSentSeq).toBe(0);
      expect([...state.pending.keys()]).toEqual([6]);
    } finally {
      gate.release();
    }
    await vi.waitFor(() => expect(received).toHaveLength(7));
    const board = await getLeaderboardUpdate(f.matchId, f.matchRunId, 6);
    expect(received[6]).toEqual(board);
    expect(board.leaderboard[0].totalPoints).toBe(3);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const channel = matchChannel(f.matchId);
    for (const event of [
      board, { ...board, throughSeq: 5 }, { ...board, throughSeq: 0 },
      { ...board, seq: 7 }, { ...board, leaderboard: Array(21).fill(board.leaderboard[0]) },
      { ...board, leaderboard: [{ ...board.leaderboard[0], email: "private" }] },
    ]) await publisher.publish(channel, JSON.stringify(event));
    await publisher.publish(matchChannel("wrong-room"), JSON.stringify(board));
    await simulateAndPublishDelivery(f.matchId, { delivery: dot });
    await vi.waitFor(() => expect(received.at(-1)).toMatchObject({ type: "ball", seq: 7 }));
    expect(warn).toHaveBeenCalledTimes(5);
    expect(received.filter((event) => event.type === "ball").map((event) => event.seq))
      .toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(received).toHaveLength(8);
    expect(state).toMatchObject({ lastSentSeq: 7, mode: "LIVE", pendingBytes: 0 });
    expect(readBatch).toHaveBeenCalledTimes(1);

    // A notification arriving before its delivery must never initiate replay.
    await publisher.publish(channel, JSON.stringify({ ...board, throughSeq: 8 }));
    await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(4));
    expect(state).toMatchObject({ lastSentSeq: 7, mode: "LIVE" });
    expect(readBatch).toHaveBeenCalledTimes(1);
    await simulateAndPublishDelivery(f.matchId, { delivery: dot });
    await vi.waitFor(() => expect(received).toHaveLength(10));
    expect(received.slice(-2)).toMatchObject([{ type: "ball", seq: 8 }, { type: "leaderboard_update", throughSeq: 8 }]);
    const closed = once(socket, "close");
    socket.close();
    await closed;
  });

  it("publishes nothing and rolls back ball, awards and marker after a later delivery conflict", async () => {
    const f = await predictionFixture(2);
    const pick = await f.predict("0-5");
    await f.play(5);
    await prisma.over.update({
      where: { inningsId_overNumber: { inningsId: f.inningsId, overNumber: 2 } },
      data: { status: "COMPLETED" },
    });
    const publish = vi.spyOn(publisher, "publish");
    await expect(simulateAndPublishDelivery(f.matchId, { delivery: dot })).rejects.toThrow("not in the upcoming state");
    expect(publish).not.toHaveBeenCalled();
    expect(await prisma.prediction.findUniqueOrThrow({ where: { id: pick.id } }))
      .toMatchObject({ points: null, scoredAt: null });
    expect(await prisma.over.findUniqueOrThrow({ where: { id: f.overId } }))
      .toMatchObject({ legalBalls: 5, scoredAt: null, status: "LIVE" });
    expect(await prisma.match.findUniqueOrThrow({ where: { id: f.matchId } })).toMatchObject({ currentSeq: 5 });
  });

  it("keeps REST authoritative without retrying a failed Redis update", async () => {
    const f = await predictionFixture();
    await f.predict("0-5");
    await f.play(5);
    await connectPublisher();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const publish = vi.spyOn(publisher, "publish").mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("unavailable"));
    await simulateAndPublishDelivery(f.matchId, { delivery: dot });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Leaderboard update failed"));
    expect(publish).toHaveBeenCalledTimes(2);
    expect(await prisma.ball.count({ where: { matchId: f.matchId } })).toBe(6);
    const result = await getLeaderboardUpdate(f.matchId, f.matchRunId, 6);
    expect(result.leaderboard).toMatchObject([{ totalPoints: 10, totalPredictions: 1 }]);
  });
});
