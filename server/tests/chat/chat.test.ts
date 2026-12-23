import { chatFixture, chatHub, generateContent, rateKey } from "./fixture.js";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/config/prisma.js";
import { redisClient } from "../../src/config/redis.js";
import { matchChannel } from "../../src/realtime/channels.js";
import { publisher } from "../../src/realtime/publisher.js";
import { simulateAndPublishDelivery } from "../../src/simulator/delivery.service.js";
import type { ChatEvent } from "../../src/validators/chat.validator.js";
import { readReplayBatch } from "../../src/websocket/replay.js";
import { dot } from "../predictions/fixture.js";
import { barrier } from "../websocket/fixture.js";

describe("persistent match chat", () => {
  it("stores a trimmed message under the authenticated user before publishing public fields to the room", async () => {
    const f = await chatFixture();
    const other = await chatFixture();
    const api = await chatHub();
    const socket = await api.connect(`/ws?matchId=${f.matchId}`);
    const outsider = await api.connect(`/ws?matchId=${other.matchId}`);
    const received: ChatEvent[] = [];
    const unexpected = vi.fn();
    socket.on("message", (data) => received.push(JSON.parse(data.toString())));
    outsider.on("message", unexpected);
    const publish = publisher.publish.bind(publisher);
    const committed: string[] = [];
    const spy = vi.spyOn(publisher, "publish").mockImplementation(async (channel, payload) => {
      const event: ChatEvent = JSON.parse(payload.toString());
      const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: event.message.id } });
      committed.push(row.id);
      return publish(channel, payload);
    });
    const text = "What a beautiful six!";
    const response = await f.post(`   ${text}  `).expect(201);
    const row = await prisma.chatMessage.findFirstOrThrow({ where: { matchId: f.matchId } });
    const user = { id: f.fans[0].id, name: f.fans[0].name };
    const message = { id: row.id, user, text, createdAt: row.createdAt.toISOString() };
    expect(row).toMatchObject({ userId: user.id, text });
    expect(committed).toEqual([row.id]);
    expect(spy).toHaveBeenCalledOnce();
    expect(response.body).toEqual({ message: { ...message, matchId: f.matchId } });
    expect(generateContent.mock.calls[0][0].contents).toBe(JSON.stringify({ text }));
    await vi.waitFor(() => expect(received).toEqual([{ type: "chat_message", matchId: f.matchId, message }]));
    expect(unexpected).not.toHaveBeenCalled();
    const [client] = api.hub.clients;
    expect(api.hub.rooms.getMetadata(client)).toMatchObject({ lastSentSeq: 0, mode: "LIVE", pendingBytes: 0 });
    env.GEMINI_API_KEY = undefined;
    const history = await request(app).get(f.url).expect(200);
    expect(history.body).toEqual({ messages: [response.body.message], hasMore: false, nextCursor: null });
    await request(app).get(other.url).expect(200, { messages: [], nextCursor: null, hasMore: false });
  });

  it("requires a valid bearer token before validation", async () => {
    const f = await chatFixture();
    await request(app).post(f.url).send({ text: "" }).expect(401);
    await request(app).post(f.url).set("Authorization", "Bearer invalid").send({ text: "Hey" }).expect(401);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("rejects invalid bodies, identity spoofing and unknown matches before charging attempts", async () => {
    const f = await chatFixture();
    const post = (url: string) => request(app).post(url).set("Authorization", f.auth());
    for (const body of [
      {}, { text: null }, { text: 1 }, { text: "" }, { text: "  " }, { text: "a".repeat(501) },
      { text: "hey\u0000" }, { text: "\nhello" }, { text: "a\u007fb" }, { text: "\ud800" },
      ...["userId", "username", "name", "role", "timestamp", "createdAt"].map((key) => ({ text: "ok", [key]: "x" })),
    ]) await post(f.url).send(body).expect(400);
    const missing = "/api/matches/missing-" + f.matchId + "/chat";
    await post(missing).send({ text: "ok" }).expect(404);
    await request(app).get(missing).expect(404);
    expect(await redisClient.exists(rateKey(f.fans[0].id))).toBe(0);
    expect(generateContent).not.toHaveBeenCalled();
    const text = "🏏".repeat(500);
    const response = await f.post(" " + text + " ").expect(201);
    expect(response.body.message.text).toBe(text);
  });

  it("pages by timestamp and ID without duplicates when timestamps tie or newer rows arrive", async () => {
    const f = await chatFixture();
    const other = await chatFixture();
    const rows = Array.from({ length: 103 }, (_, n) => ({
      id: `${f.matchId}-${String(n).padStart(3, "0")}`,
      text: String(n), matchId: f.matchId, userId: f.fans[0].id,
      createdAt: new Date(n < 40 ? 500 : 1000),
    }));
    await prisma.chatMessage.createMany({ data: rows });
    const latest = await request(app).get(f.url).expect(200);
    expect(latest.body.messages.map(({ text }: { text: string }) => text)).toEqual(rows.slice(-30).map((r) => r.text));
    expect(latest.body).toMatchObject({ hasMore: true, nextCursor: rows[73].id });
    await f.post("newer").expect(201);
    const page = await request(app).get(f.url).query({ limit: 40, before: latest.body.nextCursor }).expect(200);
    expect(page.body).toMatchObject({ hasMore: true, nextCursor: rows[33].id });
    const oldest = await request(app).get(f.url).query({ limit: 100, before: page.body.nextCursor }).expect(200);
    expect(oldest.body).toMatchObject({ hasMore: false, nextCursor: null });
    const all = [...oldest.body.messages, ...page.body.messages, ...latest.body.messages];
    expect(all.map(({ id }) => id)).toEqual(rows.map(({ id }) => id));
    await request(app).get(other.url).query({ before: rows[0].id }).expect(400);
  });

  it.each(["limit=0", "limit=-1", "limit=101", "limit=1.5", "limit=2&limit=1", "before=", "before=!", "before=unknown", "userId=x"])(
    "rejects invalid history query %s", async (query) => {
      const f = await chatFixture();
      await request(app).get(f.url + "?" + query).expect(400);
    },
  );

  it("never publishes an approved message if the database insertion fails", async () => {
    const f = await chatFixture();
    const publish = vi.spyOn(publisher, "publish");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma.chatMessage, "create").mockRejectedValueOnce(new Error("Insert failed"));
    await f.post("Good shot").expect(500);
    expect(generateContent).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect(await prisma.chatMessage.count({ where: { matchId: f.matchId } })).toBe(0);
  });

  it("retains one recoverable row and safely logs an ambiguous publication failure", async () => {
    const f = await chatFixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const publish = vi.spyOn(publisher, "publish").mockRejectedValueOnce(new Error("sensitive details"));
    const response = await f.post("Cricket").expect(201);
    expect(log).toHaveBeenCalledWith(`[REALTIME] Chat publication failed messageId=${response.body.message.id}`);
    expect(publish).toHaveBeenCalledOnce();
    const history = await request(app).get(f.url).expect(200);
    expect(history.body.messages).toEqual([response.body.message]);
  });

  it("defers chat during replay, rejects forged events and leaves delivery and leaderboard cursors alone", async () => {
    const f = await chatFixture();
    await f.play(5);
    const entered = barrier();
    const gate = barrier();
    const readBatch = vi.fn(async (...args: Parameters<typeof readReplayBatch>) => {
      const page = await readReplayBatch(...args);
      entered.release();
      await gate.wait;
      return page;
    });
    const api = await chatHub({ readBatch, maxPendingEvents: 1 });
    const socket = await api.connect(`/ws?matchId=${f.matchId}&since=0`);
    const events: unknown[] = [];
    socket.on("message", (data) => events.push(JSON.parse(data.toString())));
    const [serverSocket] = api.hub.clients;
    const state = api.hub.rooms.getMetadata(serverSocket)!;
    const broadcast = vi.spyOn(api.hub.rooms, "broadcastChat");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await entered.wait;
      await simulateAndPublishDelivery(f.matchId, { delivery: dot });
      const { body } = await f.post("Nice over").expect(201);
      const overflow = await f.post("History can recover this").expect(201);
      await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(2));
      const history = await request(app).get(f.url).expect(200);
      expect(history.body.messages).toContainEqual(overflow.body.message);
      expect(state).toMatchObject({ mode: "REPLAYING", lastSentSeq: 0 });
      expect([...state.pending.keys()]).toEqual([6]);
      expect(events).toEqual([]);
      const { matchId, ...message } = body.message;
      const event = { type: "chat_message", matchId, message };
      await publisher.publish(matchChannel("wrong"), JSON.stringify(event));
      await publisher.publish(matchChannel(matchId), JSON.stringify({ ...event, seq: 99 }));
      await publisher.publish(matchChannel(matchId), JSON.stringify({
        ...event, message: { ...message, user: { ...message.user, email: "private" } },
      }));
      await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(3));
    } finally {
      gate.release();
    }
    await vi.waitFor(() => expect(events).toHaveLength(8));
    expect(events).toMatchObject([
      ...Array.from({ length: 6 }, (_, i) => ({ type: "ball", seq: i + 1 })),
      { type: "leaderboard_update", throughSeq: 6 },
      { type: "chat_message", message: { text: "Nice over" } },
    ]);
    await f.post("Go team").expect(201);
    await vi.waitFor(() => expect(events).toHaveLength(9));
    expect(state).toMatchObject({ mode: "LIVE", lastSentSeq: 6, pendingBytes: 0 });
    expect(readBatch).toHaveBeenCalledOnce();
    await simulateAndPublishDelivery(f.matchId, { delivery: dot });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: "ball", seq: 7 }));
    expect(state.lastSentSeq).toBe(7);
  });
});
