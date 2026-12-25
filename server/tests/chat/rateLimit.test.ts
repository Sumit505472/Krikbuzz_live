import { chatFixture, chatHub, generateContent, rateKey, rejected } from "./fixture.js";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import app, { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redisClient } from "../../src/config/redis.js";
import { consumeChatAttempt } from "../../src/middleware/chatRateLimit.middleware.js";
import { publisher } from "../../src/realtime/publisher.js";
import type { ChatEvent } from "../../src/validators/chat.validator.js";

async function redisTimeUs() {
  const [seconds, micros] = await redisClient.time();
  return Number(seconds) * 1_000_000 + Number(micros);
}

function expectRetryAfter(header: string, oldestUs: number, beforeUs: number, afterUs: number) {
  // The Lua script reads Redis TIME between these samples. The request may
  // cross a whole-second boundary while other suites are running.
  const remainingSeconds = (now: number) => Math.ceil((oldestUs + 10_000_000 - now) / 1_000_000);
  expect(header).toMatch(/^[1-9]\d*$/);
  expect(Number(header)).toBeGreaterThanOrEqual(remainingSeconds(afterUs));
  expect(Number(header)).toBeLessThanOrEqual(remainingSeconds(beforeUs));
}

describe("distributed rolling chat limit", () => {
  it("allows five, denies the sixth across matches, and leaves other users independent", async () => {
    const f = await chatFixture(2);
    const other = await chatFixture();
    for (let n = 1; n <= 5; n++) {
      const response = await f.post(`Six ${n}`).expect(201);
      expect(response.headers["ratelimit-remaining"]).toBe(String(5 - n));
    }
    const key = rateKey(f.fans[0].id);
    const expiry = await redisClient.pexpiretime(key);
    const members = await redisClient.zrange(key, 0, -1, "WITHSCORES");
    const before = await redisTimeUs();
    const response = await request(app).post(other.url).set("Authorization", f.auth()).send({ text: "Next" }).expect(429);
    expectRetryAfter(response.headers["retry-after"], Number(members[1]), before, await redisTimeUs());
    expect(response.body.code).toBe("CHAT_RATE_LIMITED");
    expect(response.headers["ratelimit-remaining"]).toBe("0");
    expect(await redisClient.pexpiretime(key)).toBe(expiry);
    expect(await redisClient.zrange(key, 0, -1, "WITHSCORES")).toEqual(members);
    expect(generateContent).toHaveBeenCalledTimes(5);
    await f.post("Another fan", 1).expect(201);
  });

  it("reopens capacity after an isolated short window expires", async () => {
    const f = await chatFixture();
    const attempt = () => consumeChatAttempt(f.fans[0].id, 250);
    await Promise.all(Array.from({ length: 5 }, attempt));
    const denied = await attempt();
    expect(denied.allowed).toBe(false);
    expect(denied.retryMs).toBeGreaterThan(0);
    expect(denied.retryMs).toBeLessThanOrEqual(250);
    await delay(denied.retryMs + 20);
    expect(await attempt()).toEqual({ allowed: true, remaining: 4, retryMs: 0 });
  });

  it("uses the oldest surviving score for Retry-After and removes only expired entries", async () => {
    const f = await chatFixture();
    const key = rateKey(f.fans[0].id);
    const now = await redisTimeUs();
    const first = now - 7_100_000;
    await redisClient.zadd(key, now - 11_000_000, "old", first, "first");
    for (let n = 0; n < 4; n++) await redisClient.zadd(key, now, String(n));
    const before = await redisTimeUs();
    const response = await f.post("Soon").expect(429);
    expectRetryAfter(response.headers["retry-after"], first, before, await redisTimeUs());
    expect(await redisClient.zcard(key)).toBe(5);
    expect(await redisClient.zscore(key, "old")).toBeNull();
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("counts moderation refusals and outages before the next model request", async () => {
    const f = await chatFixture();
    generateContent.mockRejectedValueOnce(new Error()).mockResolvedValue(rejected);
    await f.post("one").expect(503);
    for (let n = 0; n < 4; n++) await f.post("two").expect(422);
    await f.post("blocked").expect(429);
    expect(generateContent).toHaveBeenCalledTimes(5);
  });

  it("returns 503 when the limiter fails, before spending quota or writing", async () => {
    const f = await chatFixture();
    const publish = vi.spyOn(publisher, "publish");
    vi.spyOn(redisClient, "eval").mockRejectedValueOnce(new Error("Redis offline"));
    const response = await f.post("Shot!").expect(503);
    expect(response.body.code).toBe("CHAT_RATE_LIMIT_UNAVAILABLE");
    expect(generateContent).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(await prisma.chatMessage.count({ where: { matchId: f.matchId } })).toBe(0);
  });

  it("admits exactly five of 20 concurrent POSTs across two apps, each delivered once", async () => {
    const f = await chatFixture();
    const api = await chatHub();
    const second = createApp();
    const socket = await api.connect(`/ws?matchId=${f.matchId}`);
    const events: ChatEvent[] = [];
    socket.on("message", (data) => events.push(JSON.parse(data.toString())));
    const publish = vi.spyOn(publisher, "publish");
    const token = f.auth();
    const responses = await Promise.all(Array.from({ length: 20 }, (_, n) =>
      request(n % 2 ? api.server : second).post(f.url).set("Authorization", token).send({ text: `shot ${n}` }),
    ));
    const accepted = responses.filter(({ status }) => status === 201);
    expect(accepted).toHaveLength(5);
    expect(responses.filter(({ status }) => status === 429)).toHaveLength(15);
    expect(generateContent).toHaveBeenCalledTimes(5);
    expect(publish).toHaveBeenCalledTimes(5);
    const saved = await prisma.chatMessage.findMany({ where: { matchId: f.matchId } });
    expect(saved).toHaveLength(5);
    const ids = saved.map(({ id }) => id).sort();
    expect(accepted.map(({ body }) => body.message.id).sort()).toEqual(ids);
    await vi.waitFor(() => expect(events).toHaveLength(5));
    expect(events.map(({ message }) => message.id).sort()).toEqual(ids);
  });
});
