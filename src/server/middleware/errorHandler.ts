import type { Request, Response, NextFunction } from "express";
import { AppError } from "../domain/errors/AppError.js";
import { mapOracleError, shouldMaskErrors } from "../db/errorMapper.js";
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

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const maskErrors = shouldMaskErrors();
  const logger = getLogger();

  const errObj = typeof err === "object" && err !== null ? (err as Record<string, unknown>) : null;
  const errCode = typeof errObj?.code === "string" ? errObj.code : "";
  const bodyParserStatus =
    typeof errObj?.status === "number" && errObj.status >= 400 && errObj.status < 500
      ? errObj.status
      : typeof errObj?.statusCode === "number" && errObj.statusCode >= 400 && errObj.statusCode < 500
        ? errObj.statusCode
        : null;

  let appErr: AppError;
  if (err instanceof AppError) {
    appErr = err;
    if (appErr.statusCode >= 500) {
      logger.error({ err, code: appErr.code, category: appErr.category, requestId: req.id }, "Server AppError");
    }
  } else if (errObj && ("errorNum" in errObj || errCode.startsWith("NJS-"))) {
    const oraNum = errObj.errorNum as number | undefined;
    logger.error({ err, errorNum: oraNum, code: errCode || undefined, requestId: req.id }, "Oracle database error");
    appErr = mapOracleError(err, maskErrors);
  } else if (bodyParserStatus && (errObj?.type === "entity.parse.failed" || errObj?.type === "entity.too.large" || errObj?.type === "parameters.too.many")) {
    appErr = new AppError(
      "VALIDATION",
      errObj.type === "entity.too.large" ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST_BODY",
      errObj.type === "entity.too.large" ? "Request body exceeds the maximum allowed size." : "Malformed request body.",
      bodyParserStatus
    );
  } else {
    logger.error({ err, requestId: req.id }, "Unhandled error");
    appErr = new AppError(
      "INTERNAL",
      "INTERNAL_ERROR",
      maskErrors
        ? `Something went wrong. Quote reference ${req.id} to support.`
        : (err as Error)?.message ?? "Internal error",
      500
    );
  }

  const safeDetails = Array.isArray(appErr.details)
    ? appErr.details.map((d) => ({
        ...(typeof d.path === "string" ? { path: d.path } : {}),
        ...(typeof d.field === "string" ? { field: d.field } : {}),
        ...(typeof d.message === "string" ? { message: d.message } : {}),
      }))
    : undefined;

  res.status(appErr.statusCode).json({
    error: {
      category: appErr.category,
      code: appErr.code,
      message: appErr.message,
      ...(safeDetails ? { details: safeDetails } : {}),
      requestId: req.id,
    },
  });
}
