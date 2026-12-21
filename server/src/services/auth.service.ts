import bcrypt from "bcrypt";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { generateToken } from "../utils/jwt.js";
import type { LoginInput, SignupInput } from "../validators/auth.validator.js";

const BCRYPT_COST = 12;

export type PublicUser = {
  id: string;
  name: string;
  email: string;
  role: string;
};

type AuthResponse = {
  token: string;
  user: PublicUser;
};

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export function toPublicUser(user: {
  id: string;
  name: string;
  email: string;
  role: string;
}): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role.toLowerCase(),
  };
}

export async function signup(input: SignupInput): Promise<AuthResponse> {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  try {
    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: "FAN",
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });

    return {
      token: generateToken(user.id),
      user: toPublicUser(user),
    };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new AppError("Email is already registered", 409);
    }

    throw error;
  }
}

export async function login(input: LoginInput): Promise<AuthResponse> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
    },
  });

  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError("Invalid email or password", 401);
  }

  return {
    token: generateToken(user.id),
    user: toPublicUser(user),
  };
}
