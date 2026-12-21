import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { ReadinessChecks } from "../src/routes/ready.routes.js";

describe("GET /api/ready", () => {
  it("reports connected dependencies when both checks succeed", async () => {
    const checks: ReadinessChecks = {
      checkDatabase: vi.fn().mockResolvedValue(undefined),
      checkRedis: vi.fn().mockResolvedValue(undefined),
    };
    const response = await request(createApp(checks)).get("/api/ready");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ready",
      database: "connected",
      redis: "connected",
    });
    expect(checks.checkDatabase).toHaveBeenCalledOnce();
    expect(checks.checkRedis).toHaveBeenCalledOnce();
  });

  it("returns safe dependency statuses when one check fails", async () => {
    const checks: ReadinessChecks = {
      checkDatabase: vi.fn().mockRejectedValue(new Error("private connection details")),
      checkRedis: vi.fn().mockResolvedValue(undefined),
    };
    const response = await request(createApp(checks)).get("/api/ready");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "not_ready",
      database: "disconnected",
      redis: "connected",
    });
    expect(JSON.stringify(response.body)).not.toContain("private connection details");
  });
});
