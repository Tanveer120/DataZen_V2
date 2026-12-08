import { AsyncLocalStorage } from "node:async_hooks";
import type oracledb from "oracledb";
import { AppError } from "../domain/errors/AppError.js";

export interface ExecutionSession {
  executionId: string;
  userId: string;
  conn: oracledb.Connection;
  deadlineMs: number;
  cancelled: boolean;
  timedOut: boolean;
  broken: boolean;
}

const sessionAls = new AsyncLocalStorage<ExecutionSession>();

export function assertNoNestedAcquisition(): void {
  if (sessionAls.getStore()) {
    throw new Error("SESSION_AFFINITY_VIOLATION: Nested getConnection() is forbidden inside an ExecutionSession.");
  }
}

export function getActiveExecutionSession(): ExecutionSession | undefined {
  return sessionAls.getStore();
}

export function assertSessionAlive(session: ExecutionSession): void {
  if (session.cancelled) {
    throw new AppError("CANCELLED", "EXECUTION_CANCELLED", "Execution was cancelled by user.", 499);
  }
  if (session.timedOut || Date.now() > session.deadlineMs) {
    session.timedOut = true;
    throw new AppError("TIMEOUT", "EXECUTION_TIMEOUT", "Report execution timed out. Try narrowing your filters.", 504);
  }
}

export async function runWithExecutionSession<T>(
  session: ExecutionSession,
  fn: () => Promise<T>
): Promise<T> {
  const remainingMs = Math.max(100, session.deadlineMs - Date.now());
  const timer = setTimeout(() => {
    session.timedOut = true;
    session.broken = true;
    session.conn.break().catch(() => {});
  }, remainingMs);

  try {
    return await sessionAls.run(session, fn);
  } finally {
    clearTimeout(timer);
  }
}
