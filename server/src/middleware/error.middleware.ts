import type { ErrorRequestHandler } from "express";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

type BodyParserError = Error & {
  status: 400 | 413;
  type: "entity.parse.failed" | "entity.too.large";
};

const isBodyParserError = (error: unknown): error is BodyParserError => {
  if (
    !(error instanceof Error) ||
    !("status" in error) ||
    !("type" in error)
  ) {
    return false;
  }

  return (
    (error.status === 400 && error.type === "entity.parse.failed") ||
    (error.status === 413 && error.type === "entity.too.large")
  );
};

export const errorMiddleware: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  const isExpectedError = error instanceof AppError;
  const isParserError = isBodyParserError(error);
  const statusCode = isExpectedError
    ? error.statusCode
    : isParserError
      ? error.status
      : 500;
  const message =
    isParserError
      ? error.type === "entity.parse.failed"
        ? "Invalid JSON request body"
        : "Request body too large"
      : isExpectedError &&
          (env.NODE_ENV !== "production" || error.statusCode < 500 ||
            error.code === "MODERATION_UNAVAILABLE" || error.code === "CHAT_RATE_LIMIT_UNAVAILABLE")
        ? error.message
        : env.NODE_ENV === "production"
          ? "Internal server error"
          : error instanceof Error
            ? error.message
            : "Internal server error";

  if (!isExpectedError && !isParserError) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    console.error(`Unhandled application error (${errorName})`);
  }

  response.status(statusCode).json({
    status: "error",
    message,
    ...(isExpectedError && error.code ? { code: error.code } : {}),
  });
};
