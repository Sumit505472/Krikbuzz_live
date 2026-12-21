import type { RequestHandler } from "express";
import { login, signup, toPublicUser } from "../services/auth.service.js";
import { AppError } from "../utils/AppError.js";
import {
  loginSchema,
  signupSchema,
} from "../validators/auth.validator.js";

export const signupController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const parsedInput = signupSchema.safeParse(request.body);

  if (!parsedInput.success) {
    throw new AppError("Invalid request body", 400);
  }

  const result = await signup(parsedInput.data);
  response.status(201).json(result);
};

export const loginController: RequestHandler = async (
  request,
  response,
): Promise<void> => {
  const parsedInput = loginSchema.safeParse(request.body);

  if (!parsedInput.success) {
    throw new AppError("Invalid request body", 400);
  }

  const result = await login(parsedInput.data);
  response.status(200).json(result);
};

export const profileController: RequestHandler = (
  request,
  response,
  next,
): void => {
  if (!request.user) {
    next(new AppError("Authentication required", 401));
    return;
  }

  response.json({ user: toPublicUser(request.user) });
};
