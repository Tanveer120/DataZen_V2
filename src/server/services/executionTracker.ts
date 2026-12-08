import type { ExecutionSession } from "../db/executionSession.js";

const inFlightExecutions = new Map<string, ExecutionSession>();

export function registerInFlight(session: ExecutionSession): void {
  inFlightExecutions.set(session.executionId, session);
}

export function unregisterInFlight(executionId: string): void {
  inFlightExecutions.delete(executionId);
}

export function cancelInFlightExecution(executionId: string, actorUserId: string, canCancelAny = false): boolean {
  const session = inFlightExecutions.get(executionId);
  if (!session) return false;
  if (!canCancelAny && session.userId !== actorUserId) return false;

  session.cancelled = true;
  session.broken = true;
  session.conn.break().catch(() => {});
  return true;
}

export function activeExecutionCount(): number {
  return inFlightExecutions.size;
}
