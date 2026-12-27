import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  TRUST_PROXY_IP: z.ipv4().optional(),
  CLIENT_URL: z.string().url().default("http://localhost:5173"),
  SIMULATION_MATCH_ID: z.string().trim().min(1).default("demo"),
  SIMULATION_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  REDIS_CHANNEL_PREFIX: z.string().regex(/^[\w:-]+$/).default("krikbuzz"),
  AI_OUTBOX_START_AT: z.iso.datetime().optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().optional(),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(8_000),
  AI_COMMENTARY_ENABLED: z.enum(["true", "false"]).default("true"),
  AI_COMMENTARY_MODE: z.enum(["OFF", "KEY_EVENTS", "ALL_EVENTS"]).default("KEY_EVENTS"),
  AI_COMMENTARY_CONCURRENT_JOBS: z.coerce.number().int().positive().max(100).default(2),
  AI_COMMENTARY_RETRY_ATTEMPTS: z.coerce.number().int().positive().max(20).default(4),
  AI_COMMENTARY_QUEUE_MAX_WAITING: z.coerce.number().int().positive().max(100_000).default(5_000),
  AI_COMMENTARY_QUEUE_RATE_LIMIT: z.coerce.number().int().positive().max(100_000).default(10),
  AI_ASK_CACHE_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(30),
  AI_ASK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().max(3_600_000).default(60_000),
  AI_ASK_RATE_LIMIT_MAX: z.coerce.number().int().positive().max(100).default(10),
  AI_SUMMARY_ENABLED: z.enum(["true", "false"]).default("true"),
  AI_SUMMARY_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(12_000),
  AI_SUMMARY_CONCURRENT_JOBS: z.coerce.number().int().positive().max(20).default(1),
  AI_SUMMARY_RETRY_ATTEMPTS: z.coerce.number().int().positive().max(20).default(3),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().max(2_147_483_647).default(30_000),
  WS_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(262_144),
  WS_REPLAY_BATCH_SIZE: z.coerce.number().int().min(1).max(1_000).default(100),
  WS_MAX_PENDING_EVENTS: z.coerce.number().int().positive().default(256),
  WS_MAX_PENDING_BYTES: z.coerce.number().int().positive().default(524_288),
  WS_BACKPRESSURE_TIMEOUT_MS: z.coerce.number().int().positive().default(2_000),
  WS_RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().max(2_147_483_647).default(500),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(86_400),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const invalidVariables = [
    ...new Set(parsedEnv.error.issues.map((issue) => issue.path.join("."))),
  ];

  throw new Error(
    `Invalid environment variables: ${invalidVariables.join(", ")}`,
  );
}

export const env = parsedEnv.data;

if (env.NODE_ENV === "production") {
  const origin = new URL(env.CLIENT_URL);
  if (origin.protocol !== "https:" || origin.origin !== env.CLIENT_URL) {
    throw new Error("CLIENT_URL must be an HTTPS origin in production");
  }
  if (env.JWT_SECRET.startsWith("replace-with-") || env.JWT_SECRET.trim().length < 32) {
    throw new Error("Configure a private JWT_SECRET in production");
  }
  if (!env.AI_OUTBOX_START_AT || Date.parse(env.AI_OUTBOX_START_AT) > Date.now()) {
    throw new Error("Set a fixed AI_OUTBOX_START_AT at or before production initialization");
  }
  if (env.SIMULATION_MATCH_ID !== "demo" || env.SIMULATION_INTERVAL_MS > 3000) {
    throw new Error("Production requires demo at intervals of at most 3000ms");
  }
}
