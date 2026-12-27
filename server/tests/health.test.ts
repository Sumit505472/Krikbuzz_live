import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import app, { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { errorMiddleware } from "../src/middleware/error.middleware.js";
import { AppError } from "../src/utils/AppError.js";

describe("reverse proxy identity", () => {
  it("trusts only the configured immediate proxy and ignores forged earlier hops", async () => {
    const saved = env.TRUST_PROXY_IP;
    try {
      for (const proxy of [undefined, "192.0.2.1", "127.0.0.1"]) {
        env.TRUST_PROXY_IP = proxy;
        const probe = express();
        probe.set("trust proxy", createApp().get("trust proxy"));
        probe.get("/", (req, res) => res.json({ ip: req.ip, protocol: req.protocol }));
        const result = await request(probe).get("/").set("X-Forwarded-For", "192.0.2.5, 192.0.2.6")
          .set("X-Forwarded-Proto", "https").expect(200);
        if (proxy === "127.0.0.1") expect(result.body).toEqual({ ip: "192.0.2.6", protocol: "https" });
        else {
          expect(result.body.ip).toMatch(/127\.0\.0\.1$/);
          expect(result.body.protocol).toBe("http");
        }
      }
    } finally {
      env.TRUST_PROXY_IP = saved;
    }
  });
});

describe("GET /api/health", () => {
  it("returns the exact health response", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });
});

describe("unknown routes", () => {
  it("returns a JSON 404 response", async () => {
    const response = await request(app).get("/api/not-a-route");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      status: "error",
      message: "Route not found",
    });
  });

  describe("request body errors", () => {
    it("returns 400 for malformed JSON", async () => {
      const response = await request(app)
        .post("/api/health")
        .set("Content-Type", "application/json")
        .send('{"invalid":');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        status: "error",
        message: "Invalid JSON request body",
      });
    });

    it("returns 413 when the JSON body exceeds the configured limit", async () => {
      const body = JSON.stringify({ value: "x".repeat(10 * 1024) });
      const response = await request(app)
        .post("/api/health")
        .set("Content-Type", "application/json")
        .send(body);

      expect(response.status).toBe(413);
      expect(response.body).toEqual({
        status: "error",
        message: "Request body too large",
      });
    });
  });

  describe("production error responses", () => {
    it("does not expose internal AppError messages for server errors", async () => {
      const originalNodeEnv = env.NODE_ENV;
      env.NODE_ENV = "production";

      try {
        const errorTestApp = express();
        errorTestApp.get("/error", (_request, _response, next) => {
          next(new AppError("Database connection string leaked", 500));
        });
        errorTestApp.use(errorMiddleware);

        const response = await request(errorTestApp).get("/error");

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
          status: "error",
          message: "Internal server error",
        });
        expect(response.body).not.toHaveProperty("stack");
      } finally {
        env.NODE_ENV = originalNodeEnv;
      }
    });

    it("does not log unexpected error details that may contain credentials", async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const errorTestApp = express();
      errorTestApp.get("/error", (_request, _response, next) => {
        next(new Error("postgresql://krikbuzz:private-password@localhost/krikbuzz"));
      });
      errorTestApp.use(errorMiddleware);

      try {
        await request(errorTestApp).get("/error");

        expect(errorLog).toHaveBeenCalledWith("Unhandled application error (Error)");
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private-password");
      } finally {
        errorLog.mockRestore();
      }
    });
  });
});
