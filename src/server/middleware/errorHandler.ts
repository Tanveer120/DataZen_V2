import type { Request, Response, NextFunction } from "express";
import { AppError } from "../domain/errors/AppError.js";
import { mapOracleError } from "../db/errorMapper.js";
import { getEnv } from "../config/env.js";
import { getLogger } from "../config/logger.js";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      category: "NOT_FOUND",
      code: "ROUTE_NOT_FOUND",
      message: `Route not found: ${req.method} ${req.path}`,
      requestId: req.id,
    },
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const isProd = getEnv().NODE_ENV === "production";
  const logger = getLogger();

  let appErr: AppError;
  if (err instanceof AppError) {
    appErr = err;
  } else if (typeof err === "object" && err !== null && "errorNum" in err) {
    appErr = mapOracleError(err, isProd);
  } else {
    logger.error({ err, requestId: req.id }, "Unhandled error");
    appErr = new AppError(
      "INTERNAL",
      "INTERNAL_ERROR",
      isProd ? `Something went wrong. Quote reference ${req.id} to support.` : (err as Error)?.message ?? "Internal error",
      500
    );
  }

  res.status(appErr.statusCode).json({
    error: {
      category: appErr.category,
      code: appErr.code,
      message: appErr.message,
      ...(appErr.details ? { details: appErr.details } : {}),
      requestId: req.id,
    },
  });
}
