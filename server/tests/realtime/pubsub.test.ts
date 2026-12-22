import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/config/prisma.js";
import * as redis from "../../src/config/redis.js";
import { UserRole } from "../../src/generated/prisma/enums.js";
import { matchChannel } from "../../src/realtime/channels.js";
import { closePublisher, connectPublisher, publisher } from "../../src/realtime/publisher.js";
import { subscribeToDeliveries } from "../../src/realtime/subscriber.js";
import { getDeliveryReplay, simulateMatchDelivery } from "../../src/services/match.service.js";
import { simulateAndPublishDelivery, simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import { generateToken } from "../../src/utils/jwt.js";
import { createSimulatorFixture, deleteSimulatorFixture, type SimulatorFixture } from "../simulator/fixture.js";
import { nextEvent, startTestHub, type TestHub } from "../websocket/fixture.js";

let api: TestHub;
let match: SimulatorFixture;

beforeAll(async () => {
  api = await startTestHub({ reconcileIntervalMs: 60_000 });
  await connectPublisher();
});

beforeEach(async () => {
  match = await createSimulatorFixture();
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const client of api.hub.clients) client.terminate();
  await deleteSimulatorFixture(match);
});

afterAll(async () => {
  await Promise.all([api.close(), closePublisher(), prisma.$disconnect()]);
});

describe("committed match Pub/Sub", () => {
  it("publishes one admin response to fans on two API instances", async () => {
    const second = await startTestHub();
    const admin = await prisma.user.create({
      data: {
        email: `pubsub-${randomUUID()}@example.com`,
        name: "Admin",
        passwordHash: "unused-test-hash",
        role: UserRole.ADMIN,
      },
    });
    try {
      const path = `/ws?matchId=${match.matchId}&since=0`;
      const clients = await Promise.all([api.connect(path), second.connect(path)]);
      const messages = Promise.all(clients.map(nextEvent));
      const publish = vi.spyOn(publisher, "publish");
      const response = await request(api.server)
        .post(`/api/matches/${match.matchId}/simulate`)
        .set("Authorization", `Bearer ${generateToken(admin.id)}`)
        .send({})
        .expect(200);
      expect(await messages).toEqual([response.body, response.body]);
      expect(await getDeliveryReplay(match.matchId, 0)).toEqual({ balls: [response.body] });
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith(matchChannel(match.matchId), JSON.stringify(response.body));
    } finally {
      await second.close();
      await prisma.user.delete({ where: { id: admin.id } });
    }
  });

  it("receives an automatic delivery from the standalone simulator process", async () => {
    const socket = await api.connect(`/ws?matchId=${match.matchId}`);
    const child = spawn(process.execPath, ["--import", "tsx", "src/simulator/simulator.runner.ts"], {
      env: {
        ...process.env,
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        SIMULATION_MATCH_ID: match.matchId,
        SIMULATION_INTERVAL_MS: "60000",
      },
      windowsHide: true,
      stdio: "ignore",
    });
    const exited = once(child, "exit");
    try {
      const [message] = await once(socket, "message", { signal: AbortSignal.timeout(15_000) });
      const event: unknown = JSON.parse(message.toString());
      expect(event).toMatchObject({ type: "ball", matchId: match.matchId, seq: 1 });
      expect(await getDeliveryReplay(match.matchId, 0)).toEqual({ balls: [event] });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
      try {
        await exited;
      } finally {
        clearTimeout(timer);
      }
    }
  }, 25_000);

  it("discards invalid JSON, incomplete scores, unsafe sequences and channel mismatches", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broadcast = vi.spyOn(api.hub.rooms, "broadcastToMatch");
    const channel = matchChannel(match.matchId);
    const socket = await api.connect(`/ws?matchId=${match.matchId}`);
    const [serverSocket] = api.hub.clients;
    await vi.waitFor(() => expect(api.hub.rooms.getMetadata(serverSocket)?.mode).toBe("LIVE"));
    const { event } = await simulateNextDelivery(match.matchId);
    const received = nextEvent(socket);
    await publisher.publish(channel, "{");
    await publisher.publish(channel, JSON.stringify({ ...event, score: {} }));
    await publisher.publish(channel, JSON.stringify({ ...event, seq: Number.MAX_SAFE_INTEGER + 1 }));
    await publisher.publish(matchChannel(randomUUID()), JSON.stringify(event));
    await publisher.publish(channel, JSON.stringify(event));
    expect(await received).toEqual(event);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it("resubscribes after loss of its own dedicated connection", async () => {
    const create = vi.spyOn(redis, "createRedisClient");
    const received = vi.fn();
    const subscription = await subscribeToDeliveries(received);
    try {
      const connection = create.mock.results[0].value;
      const closed = once(connection, "close");
      connection.disconnect(true);
      await closed;
      expect(subscription.isReady()).toBe(false);
      await vi.waitFor(() => expect(subscription.isReady()).toBe(true), { timeout: 4_000 });
      const result = await simulateAndPublishDelivery(match.matchId);
      await vi.waitFor(() => expect(received).toHaveBeenCalledWith(result.event));
      expect(received).toHaveBeenCalledTimes(1);
    } finally {
      await subscription.close();
    }
  }, 8_000);

  it("does not publish when a conflict after the ball insert rolls back the transaction", async () => {
    const publish = vi.spyOn(publisher, "publish");
    await prisma.over.create({
      data: { matchId: match.matchId, inningsId: match.inningsId, overNumber: 2, status: "COMPLETED" },
    });
    await expect(simulateAndPublishDelivery(match.matchId)).rejects.toThrow("not in the upcoming state");
    expect(publish).not.toHaveBeenCalled();
    expect(await prisma.ball.count({ where: { matchId: match.matchId } })).toBe(0);
    expect(await getDeliveryReplay(match.matchId, 0)).toEqual({ balls: [] });
  });

  it.each(["reject", "timeout"])("preserves the commit on publish %s without retries", async (mode) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const publish = vi.spyOn(publisher, "publish");
    if (mode === "timeout") {
      publish.mockImplementationOnce(() => new Promise<number>(() => {}));
    } else {
      publish.mockRejectedValueOnce(new Error("private connection details"));
    }

    const event = await simulateMatchDelivery(match.matchId);
    expect(event.seq).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("seq=1"));
    expect(error.mock.calls.flat().join(" ")).not.toContain("private connection details");
    expect(await getDeliveryReplay(match.matchId, 0)).toEqual({ balls: [event] });
    expect(await prisma.ball.count({ where: { matchId: match.matchId } })).toBe(1);
  });
});
