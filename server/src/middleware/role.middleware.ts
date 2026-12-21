import type { RequestHandler } from "express";
import type { UserRole as UserRoleType } from "../generated/prisma/enums.js";
import { AppError } from "../utils/AppError.js";

export function authorize(...allowedRoles: UserRoleType[]): RequestHandler {
  return (request, _response, next): void => {
    if (!request.user) {
      next(new AppError("Authentication required", 401));
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      next(new AppError("Forbidden", 403));
      return;
    }

    next();
  };
}
