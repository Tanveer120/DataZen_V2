import { describe, it, expect, vi, beforeAll } from "vitest";
import { runWithExecutionSession, assertNoNestedAcquisition } from "../../src/server/db/executionSession.js";
import { ConcurrencySemaphore, acquireUserSlot, releaseUserSlot } from "../../src/server/services/semaphore.js";
import { storePendingInput, getPendingInput, deletePendingInput } from "../../src/server/services/inputService.js";
import { registerInFlight, cancelInFlightExecution, unregisterInFlight } from "../../src/server/services/executionTracker.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 7 — ExecutionSession, GTT Inputs, Concurrency Semaphores & Cancellation", () => {
  it("blocks nested getConnection() inside an ExecutionSession via AsyncLocalStorage", async () => {
    const fakeConn = { break: vi.fn().mockResolvedValue(undefined) };
    await runWithExecutionSession(
      {
        executionId: "exec-1",
        userId: "user-1",
        conn: fakeConn as never,
        deadlineMs: Date.now() + 5000,
        cancelled: false,
        timedOut: false,
        broken: false,
      },
      async () => {
        await Promise.resolve();
        expect(() => assertNoNestedAcquisition()).toThrow(/SESSION_AFFINITY_VIOLATION/);
      }
    );
    expect(() => assertNoNestedAcquisition()).not.toThrow();
  });

  it("parses, deduplicates, coerces, and enforces ownership & 50k cap on large inputs", () => {
    const saved = storePendingInput("user-1", "101, 102\n101\nBAD\t103", "NUMBER");
    expect(saved.values).toEqual([101, 102, 103]);
    expect(saved.duplicateCount).toBe(1);
    expect(saved.invalidCount).toBe(1);

    expect(getPendingInput(saved.setRef, "user-1").values).toHaveLength(3);
    expect(() => getPendingInput(saved.setRef, "other-user")).toThrow(/not found/i);
    expect(deletePendingInput(saved.setRef, "user-1")).toBe(true);

    const overLimit = Array.from({ length: 50001 }, (_, i) => `P${i}`).join("\n");
    expect(() => storePendingInput("user-1", overLimit, "TEXT")).toThrow(/50000/);
  });

  it("enforces global and per-user concurrency semaphores with 429", async () => {
    const sem = new ConcurrencySemaphore(1, 30);
    await sem.acquire();
    await expect(sem.acquire()).rejects.toThrow(/busy processing reports/i);
    sem.release();
    await sem.acquire();
    sem.release();

    acquireUserSlot("u-99", 2);
    acquireUserSlot("u-99", 2);
    expect(() => acquireUserSlot("u-99", 2)).toThrow(/already have 2 reports running/i);
    releaseUserSlot("u-99");
    releaseUserSlot("u-99");
  });

  it("cancels an in-flight execution and invokes conn.break()", () => {
    const breakMock = vi.fn().mockResolvedValue(undefined);
    const session = {
      executionId: "exec-cancel-1",
      userId: "user-1",
      conn: { break: breakMock } as never,
      deadlineMs: Date.now() + 10000,
      cancelled: false,
      timedOut: false,
      broken: false,
    };
    registerInFlight(session);
    expect(cancelInFlightExecution("exec-cancel-1", "other-user", false)).toBe(false);
    expect(cancelInFlightExecution("exec-cancel-1", "user-1", false)).toBe(true);
    expect(session.cancelled).toBe(true);
    expect(breakMock).toHaveBeenCalledTimes(1);
    unregisterInFlight("exec-cancel-1");
  });
});
