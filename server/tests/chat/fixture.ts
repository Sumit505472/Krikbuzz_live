import { randomUUID } from "node:crypto";
import type { GenerateContentParameters } from "@google/genai";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, onTestFinished, vi } from "vitest";
import app from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { connectRedis, disconnectRedis, redisClient } from "../../src/config/redis.js";
import { closePublisher, connectPublisher } from "../../src/realtime/publisher.js";
import { predictionFixture } from "../predictions/fixture.js";
import { startTestHub } from "../websocket/fixture.js";

interface ModelOutput {
  text?: string;
  candidates: { finishReason: string }[];
}

export const generateContent = vi.fn<(params: GenerateContentParameters) => Promise<ModelOutput>>();
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

export function modelOutput(text: string): ModelOutput {
  return { text, candidates: [{ finishReason: "STOP" }] };
}

export const approved = modelOutput('{"allowed":true,"category":"safe"}');
export const rejected = modelOutput('{"allowed":false,"category":"abuse"}');

beforeAll(async () => {
  await connectRedis();
  await connectPublisher();
});

beforeEach(() => {
  env.GEMINI_API_KEY = randomUUID();
  env.GEMINI_MODEL = "test-model";
  env.GEMINI_TIMEOUT_MS = 1_000;
  generateContent.mockReset().mockResolvedValue(approved);
});

afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await Promise.all([disconnectRedis(), closePublisher()]); });

export const rateKey = (userId: string) => `${env.REDIS_CHANNEL_PREFIX}:ratelimit:chat:${userId}`;

export async function chatFixture(count = 1) {
  const f = await predictionFixture(3, count);
  const url = f.url + "/chat";
  onTestFinished(async () => { await redisClient.del(...f.fans.map(({ id }) => rateKey(id))); });
  return {
    ...f,
    url,
    post: (text: string, fan = 0) =>
      request(app).post(url).set("Authorization", f.auth(fan)).send({ text }),
  };
}

export async function chatHub(options?: Parameters<typeof startTestHub>[0]) {
  const api = await startTestHub({ reconcileIntervalMs: 60_000, ...options });
  onTestFinished(() => api.close());
  return api;
}
