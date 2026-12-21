import "dotenv/config";
import { z } from "zod";
import { disconnectDatabase } from "../src/config/prisma.js";
import { AppError } from "../src/utils/AppError.js";
import { seedAdminAccount } from "../src/services/admin-seed.service.js";

const adminSeedSchema = z.object({
  ADMIN_NAME: z.string().trim().min(1).max(100),
  ADMIN_EMAIL: z.string().trim().toLowerCase().email(),
  ADMIN_PASSWORD: z
    .string()
    .min(8)
    .refine((password) => Buffer.byteLength(password, "utf8") <= 72),
});

async function main(): Promise<void> {
  const parsed = adminSeedSchema.safeParse(process.env);

  if (!parsed.success) {
    throw new Error(
      "Set valid ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD before running the admin seed",
    );
  }

  const result = await seedAdminAccount({
    name: parsed.data.ADMIN_NAME,
    email: parsed.data.ADMIN_EMAIL,
    password: parsed.data.ADMIN_PASSWORD,
  });

  console.log(
    result === "created"
      ? "Admin account created"
      : "Admin account already exists; no changes made",
  );
}

void main()
  .catch((error: unknown) => {
    if (error instanceof AppError && error.statusCode === 409) {
      console.error("Admin seed conflict: the configured email belongs to a fan account");
    } else if (
      error instanceof Error &&
      error.message.startsWith("Set valid ")
    ) {
      console.error(error.message);
    } else {
      const errorName = error instanceof Error ? error.name : "UnknownError";
      console.error(`Admin seed failed (${errorName})`);
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
