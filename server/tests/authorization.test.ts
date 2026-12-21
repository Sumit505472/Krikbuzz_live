import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { UserRole } from "../src/generated/prisma/enums.js";
import { authenticate } from "../src/middleware/auth.middleware.js";
import { errorMiddleware } from "../src/middleware/error.middleware.js";
import { authorize } from "../src/middleware/role.middleware.js";
import { seedAdminAccount } from "../src/services/admin-seed.service.js";
import app from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/prisma.js";
import { generateToken } from "../src/utils/jwt.js";

const makeEmail = (): string => `authz-${randomUUID()}@example.com`;

const protectedTestApp = express();
protectedTestApp.get(
  "/admin",
  authenticate,
  authorize(UserRole.ADMIN),
  (_request, response) => {
    response.status(204).end();
  },
);
protectedTestApp.get(
  "/fan-or-admin",
  authenticate,
  authorize(UserRole.FAN, UserRole.ADMIN),
  (_request, response) => {
    response.json({ authorized: true });
  },
);
protectedTestApp.use(errorMiddleware);

async function createFan(): Promise<{
  id: string;
  token: string;
  email: string;
}> {
  const email = makeEmail();
  const response = await request(app)
    .post("/api/auth/signup")
    .send({ name: "Test Fan", email, password: "Testing123!" });

  expect(response.status).toBe(201);
  const id = response.body.user?.id;
  const token = response.body.token;

  if (typeof id !== "string" || typeof token !== "string") {
    throw new Error("Signup response is missing the user ID or token");
  }

  return {
    id,
    token,
    email,
  };
}

async function createAdmin(email = makeEmail()): Promise<{
  id: string;
  token: string;
}> {
  await seedAdminAccount({
    name: "Test Admin",
    email,
    password: "AdminTest123!",
  });
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email },
    select: { id: true },
  });

  return { id: admin.id, token: generateToken(admin.id) };
}

function expiredToken(userId: string): string {
  return jwt.sign({}, env.JWT_SECRET, {
    algorithm: "HS256",
    subject: userId,
    expiresIn: -1,
  });
}

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/auth/me", () => {
  it("returns the authenticated database user without a password hash", async () => {
    const fan = await createFan();
    const response = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${fan.token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: {
        id: fan.id,
        name: "Test Fan",
        email: fan.email,
        role: "fan",
      },
    });
    expect(response.body.user).not.toHaveProperty("passwordHash");
  });

  it("returns 401 for missing or malformed authorization headers", async () => {
    const missing = await request(app).get("/api/auth/me");
    const malformed = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Basic sometoken");
    const incompleteBearer = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer");

    expect(missing.status).toBe(401);
    expect(malformed.status).toBe(401);
    expect(incompleteBearer.status).toBe(401);
  });

  it("returns 401 for invalid and expired JWTs", async () => {
    const fan = await createFan();
    const invalid = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer invalid.token.value");
    const expired = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${expiredToken(fan.id)}`);

    expect(invalid.status).toBe(401);
    expect(expired.status).toBe(401);
  });

  it("rejects a valid token after its user has been deleted", async () => {
    const fan = await createFan();
    await prisma.user.delete({ where: { id: fan.id } });

    const response = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${fan.token}`);

    expect(response.status).toBe(401);
  });
});

describe("role authorization", () => {
  it("denies a fan access to admin-only routes", async () => {
    const fan = await createFan();
    const response = await request(protectedTestApp)
      .get("/admin")
      .set("Authorization", `Bearer ${fan.token}`);

    expect(response.status).toBe(403);
  });

  it("allows an admin to access admin-only routes", async () => {
    const admin = await createAdmin();
    const response = await request(protectedTestApp)
      .get("/admin")
      .set("Authorization", `Bearer ${admin.token}`);

    expect(response.status).toBe(204);
  });

  it("supports multiple allowed roles and returns 401 when unauthenticated", async () => {
    const fan = await createFan();
    const fanResponse = await request(protectedTestApp)
      .get("/fan-or-admin")
      .set("Authorization", `Bearer ${fan.token}`);
    const admin = await createAdmin();
    const adminResponse = await request(protectedTestApp)
      .get("/fan-or-admin")
      .set("Authorization", `Bearer ${admin.token}`);
    const unauthenticatedResponse = await request(protectedTestApp).get("/admin");

    expect(fanResponse.status).toBe(200);
    expect(adminResponse.status).toBe(200);
    expect(unauthenticatedResponse.status).toBe(401);
  });

  it("uses the current database role after token issuance", async () => {
    const fan = await createFan();
    await prisma.user.update({
      where: { id: fan.id },
      data: { role: UserRole.ADMIN },
    });

    const response = await request(protectedTestApp)
      .get("/admin")
      .set("Authorization", `Bearer ${fan.token}`);

    expect(response.status).toBe(204);
  });
});

describe("admin seeding", () => {
  it("is repeatable without changing an existing admin password", async () => {
    const email = makeEmail();
    const firstResult = await seedAdminAccount({
      name: "Seeded Admin",
      email,
      password: "Original123!",
    });
    const original = await prisma.user.findUniqueOrThrow({
      where: { email },
      select: { passwordHash: true, role: true, name: true },
    });

    const secondResult = await seedAdminAccount({
      name: "Changed Admin Name",
      email: email.toUpperCase(),
      password: "Replacement123!",
    });
    const afterRepeat = await prisma.user.findUniqueOrThrow({
      where: { email },
      select: { passwordHash: true, role: true, name: true },
    });

    expect(firstResult).toBe("created");
    expect(secondResult).toBe("already_exists");
    expect(afterRepeat).toEqual(original);
    expect(original.role).toBe(UserRole.ADMIN);
  });

  it("does not promote a fan whose email is configured for admin seeding", async () => {
    const fan = await createFan();

    await expect(
      seedAdminAccount({
        name: "Should Not Promote",
        email: fan.email,
        password: "AdminTest123!",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    const storedFan = await prisma.user.findUniqueOrThrow({
      where: { id: fan.id },
      select: { role: true },
    });
    expect(storedFan.role).toBe(UserRole.FAN);
  });
});
