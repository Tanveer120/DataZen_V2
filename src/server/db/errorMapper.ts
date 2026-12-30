import { AppError } from "../domain/errors/AppError.js";

export function shouldMaskErrors(): boolean {
  const env = process.env.NODE_ENV;
  if (env === "development" || env === "test") {
    return process.env.MASK_ERROR_DETAILS === "true";
  }
  return process.env.EXPOSE_ERROR_DETAILS !== "true";
}

export function mapOracleError(err: unknown, isProduction = shouldMaskErrors()): AppError {
  const e = err as { errorNum?: number; message?: string; code?: string };
  const ora = e?.errorNum;

  if (ora === 942) {
    return new AppError(
      "ORACLE_EXECUTION",
      "ORACLE_INSUFFICIENT_PRIVILEGE",
      "This report references data the reporting account can no longer read. Contact an administrator.",
      500
    );
  }
  if (ora === 1722 || ora === 1858 || ora === 1843 || ora === 1861) {
    return new AppError(
      "ORACLE_EXECUTION",
      "ORACLE_DATA_CONVERSION",
      "A value could not be interpreted for one of the filters or parameters.",
      400
    );
  }
  if (ora === 1013) {
    return new AppError("CANCELLED", "EXECUTION_CANCELLED", "Execution was cancelled.", 499);
  }
  if (ora === 1555) {
    return new AppError(
      "ORACLE_EXECUTION",
      "ORACLE_QUERY_FAILED",
      "The query ran too long against changing data; try narrowing your filters.",
      500
    );
  }
  if (ora === 1) {
    return new AppError("VALIDATION", "DUPLICATE_RECORD", "A record with this unique identifier already exists.", 409);
  }
  if (ora === 20001 || ora === 20002 || ora === 20003) {
    return new AppError(
      "VALIDATION",
      "IMMUTABLE_RECORD",
      "Published or archived report versions cannot be modified or deleted.",
      409
    );
  }
  if (
    ora === 12154 ||
    ora === 12541 ||
    ora === 12514 ||
    ora === 12505 ||
    ora === 12528 ||
    ora === 12537 ||
    ora === 28000 ||
    e?.code === "NJS-510" ||
    e?.code === "NJS-500" ||
    e?.code === "NJS-040"
  ) {
    return new AppError(
      "ORACLE_CONNECTION",
      "ORACLE_UNAVAILABLE",
      "Reporting database is temporarily unavailable.",
      503
    );
  }

  return new AppError(
    "ORACLE_EXECUTION",
    "ORACLE_QUERY_FAILED",
    isProduction ? "A database error occurred while processing the request." : e?.message ?? "Oracle query failed",
    500
  );
}

export function safeErrorMessage(err: unknown, isProduction = shouldMaskErrors()): string {
  if (err instanceof AppError) return err.message;
  if (
    typeof err === "object" &&
    err !== null &&
    ("errorNum" in err || (typeof (err as { code?: unknown }).code === "string" && (err as { code: string }).code.startsWith("NJS-")))
  ) {
    return mapOracleError(err, isProduction).message;
  }
  if (!isProduction && err instanceof Error) return err.message;
  return "An unexpected error occurred while processing your request.";
}
