import type { ErrorRequestHandler } from "express";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

export const errorMiddleware: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  const isExpectedError = error instanceof AppError;
  const statusCode = isExpectedError ? error.statusCode : 500;
  const message = isExpectedError
    ? error.message
    : env.NODE_ENV === "production"
      ? "Internal server error"
      : error instanceof Error
        ? error.message
        : "Internal server error";

  if (!isExpectedError) {
    console.error(error);
  }

  response.status(statusCode).json({
    status: "error",
    message,
  });
};
