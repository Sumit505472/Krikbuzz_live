import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  CLIENT_URL: z.string().url().default("http://localhost:5173"),
  SIMULATION_MATCH_ID: z.string().trim().min(1).default("demo"),
  SIMULATION_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  REDIS_CHANNEL_PREFIX: z.string().regex(/^[\w:-]+$/).default("krikbuzz"),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().max(2_147_483_647).default(30_000),
  WS_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(262_144),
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
