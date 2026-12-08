export type ErrorCategory =
  | "AUTHENTICATION"
  | "AUTHORIZATION"
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "ORACLE_CONNECTION"
  | "ORACLE_EXECUTION"
  | "TIMEOUT"
  | "CANCELLED"
  | "LIMIT"
  | "INTERNAL";

export class AppError extends Error {
  readonly category: ErrorCategory;
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Array<{ path?: string; field?: string; message?: string }>;

  constructor(
    category: ErrorCategory,
    code: string,
    message: string,
    statusCode: number,
    details?: Array<{ path?: string; field?: string; message?: string }>
  ) {
    super(message);
    this.name = "AppError";
    this.category = category;
    this.code = code;
    this.statusCode = statusCode;
    if (details) this.details = details;
  }
}

export const validationError = (message: string, details?: AppError["details"]) =>
  new AppError("VALIDATION", "VALIDATION_BODY", message, 400, details);

export const authError = (message = "Authentication required", code = "AUTH_TOKEN_INVALID") =>
  new AppError("AUTHENTICATION", code, message, 401);

export const authzError = (message = "Permission denied", code = "AUTHZ_PERMISSION_DENIED") =>
  new AppError("AUTHORIZATION", code, message, 403);

export const notFoundError = (message = "Resource not found", code = "NOT_FOUND") =>
  new AppError("NOT_FOUND", code, message, 404);
