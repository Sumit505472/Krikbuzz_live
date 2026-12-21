import bcrypt from "bcrypt";
import { UserRole } from "../generated/prisma/enums.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";

const BCRYPT_COST = 12;

export type AdminSeedInput = {
  name: string;
  email: string;
  password: string;
};

export type AdminSeedResult = "created" | "already_exists";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

async function findExistingAdmin(email: string): Promise<AdminSeedResult | null> {
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { role: true },
  });

  if (!existingUser) {
    return null;
  }

  if (existingUser.role === UserRole.ADMIN) {
    return "already_exists";
  }

  throw new AppError("Email belongs to an existing fan account", 409);
}

export async function seedAdminAccount(
  input: AdminSeedInput,
): Promise<AdminSeedResult> {
  const email = input.email.trim().toLowerCase();
  const existingAdmin = await findExistingAdmin(email);

  if (existingAdmin) {
    return existingAdmin;
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  try {
    await prisma.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        role: UserRole.ADMIN,
      },
      select: { id: true },
    });

    return "created";
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }

    const userCreatedConcurrently = await findExistingAdmin(email);

    if (userCreatedConcurrently) {
      return userCreatedConcurrently;
    }

    throw error;
  }
}
