import "dotenv/config";
import { randomBytes } from "node:crypto";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must point to an isolated test database");
}

const testDatabaseName = new URL(testDatabaseUrl).pathname.slice(1);

if (!testDatabaseName.endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL must use a database name ending in _test");
}

process.env.DATABASE_URL = testDatabaseUrl;
process.env.NODE_ENV = "test";
// A local server key must never spend provider quota in the test process.
delete process.env.GEMINI_API_KEY;
delete process.env.GEMINI_MODEL;
process.env.REDIS_CHANNEL_PREFIX = `krikbuzz-test-${randomBytes(12).toString("hex")}`;
process.env.JWT_SECRET ??= randomBytes(64).toString("hex");
process.env.REDIS_URL ??= "redis://localhost:6379";
