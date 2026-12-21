import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import app from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/prisma.js";
import { verifyToken } from "../src/utils/jwt.js";

const makeEmail = (): string => `auth-${randomUUID()}@example.com`;

const signupRequest = (
  email: string,
  extraFields: Record<string, unknown> = {},
) =>
  request(app).post("/api/auth/signup").send({
    name: "  Sumit Fan  ",
    email,
    password: "Testing123!",
    ...extraFields,
  });

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/auth/signup", () => {
  it("creates a fan account, normalizes fields, and returns a verifiable token", async () => {
    const email = makeEmail();
    const response = await signupRequest(`  ${email.toUpperCase()}  `);

    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({
      name: "Sumit Fan",
      email,
      role: "fan",
    });
    expect(response.body).toHaveProperty("token");
    expect(response.body).not.toHaveProperty("user.passwordHash");
    expect(verifyToken(response.body.token).sub).toBe(response.body.user.id);

    const storedUser = await prisma.user.findUnique({
      where: { email },
      select: { passwordHash: true, role: true },
    });

    expect(storedUser?.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(await bcrypt.compare("Testing123!", storedUser?.passwordHash ?? "")).toBe(
      true,
    );
    expect(storedUser?.role).toBe("FAN");
  });

  it("rejects duplicate and case-insensitive duplicate emails", async () => {
    const email = makeEmail();
    const first = await signupRequest(email.toUpperCase());
    const duplicate = await signupRequest(email);

    expect(first.status).toBe(201);
    expect(duplicate.status).toBe(409);

    const caseInsensitiveDuplicate = await signupRequest(email.toUpperCase());
    expect(caseInsensitiveDuplicate.status).toBe(409);
  });

  it("handles concurrent duplicate signup attempts through the unique constraint", async () => {
    const email = makeEmail();
    const responses = await Promise.all([
      signupRequest(email),
      signupRequest(email),
    ]);

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it.each([
    ["invalid email", { email: "not-an-email" }],
    ["weak password", { password: "short" }],
    ["password over bcrypt's byte limit", { password: "é".repeat(37) }],
    ["admin role input", { role: "ADMIN" }],
  ])("returns 400 for %s", async (_case, overrides) => {
    const response = await signupRequest(makeEmail(), overrides);

    expect(response.status).toBe(400);
  });
});

describe("POST /api/auth/login", () => {
  it("logs in with a normalized email and returns the same public shape", async () => {
    const email = makeEmail();
    const signupResponse = await signupRequest(email);
    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: email.toUpperCase(), password: "Testing123!" });

    expect(signupResponse.status).toBe(201);
    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(signupResponse.body.user);
    expect(response.body).toHaveProperty("token");
    expect(response.body).not.toHaveProperty("user.passwordHash");
  });

  it("returns the same generic error for an incorrect password or missing account", async () => {
    const email = makeEmail();
    await signupRequest(email);

    const incorrectPassword = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "WrongPass123!" });
    const nonexistentAccount = await request(app)
      .post("/api/auth/login")
      .send({ email: makeEmail(), password: "WrongPass123!" });

    expect(incorrectPassword.status).toBe(401);
    expect(nonexistentAccount.status).toBe(401);
    expect(incorrectPassword.body).toEqual(nonexistentAccount.body);
  });

  it("rejects malformed login input", async () => {
    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: "invalid", password: "short" });

    expect(response.status).toBe(400);
  });
});

describe("JWT verification", () => {
  it("rejects expired and invalid tokens", () => {
    const expiredToken = jwt.sign({}, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: "expired-user",
      expiresIn: -1,
    });

    expect(() => verifyToken(expiredToken)).toThrow("Invalid or expired token");
    expect(() => verifyToken("not-a-jwt")).toThrow("Invalid or expired token");
  });
});
