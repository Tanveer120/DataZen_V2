import { AppError } from "../domain/errors/AppError.js";

export function mapOracleError(err: unknown, isProduction = false): AppError {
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
  if (ora === 12154 || ora === 12541 || ora === 12514 || e?.code === "NJS-510") {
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

export function safeErrorMessage(err: unknown, isProduction = process.env.NODE_ENV === "production"): string {
  if (err instanceof AppError) return err.message;
  if (typeof err === "object" && err !== null && "errorNum" in err) {
    return mapOracleError(err, isProduction).message;
  }
  if (!isProduction && err instanceof Error) return err.message;
  return "An unexpected error occurred while processing your request.";
}
