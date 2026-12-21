import type { RequestHandler } from "express";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { verifyToken } from "../utils/jwt.js";

const bearerTokenPattern = /^Bearer\s+(\S+)$/i;

export const authenticate: RequestHandler = async (
  request,
  _response,
  next,
): Promise<void> => {
  const authorization = request.get("authorization");
  const match = authorization?.match(bearerTokenPattern);

  if (!match) {
    next(new AppError("Authentication required", 401));
    return;
  }

  const payload = verifyToken(match[1]);

  if (!payload.sub) {
    next(new AppError("Invalid or expired token", 401));
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  if (!user) {
    next(new AppError("Invalid or expired token", 401));
    return;
  }

  request.user = user;
  next();
};
