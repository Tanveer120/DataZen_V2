import { Router, type Request, type Response } from "express";
import express from "express";
import { z } from "zod";
import { authenticateApi, authorize } from "../server/middleware/authenticate.js";
import { authzError, validationError } from "../server/domain/errors/AppError.js";
import { storePendingInput, deletePendingInput } from "../server/services/inputService.js";
import { cancelInFlightExecution } from "../server/services/executionTracker.js";
import { recordAuditEvent } from "../server/services/auditService.js";

const CreateInputSchema = z.object({
  rawText: z.string().min(1, "Input set is empty.").max(1_000_000, "Input set exceeds 1MB limit."),
  dataType: z.enum(["TEXT", "NUMBER", "DATE"]).default("TEXT"),
});

export function createExecutionApiRouter(): Router {
  const router = Router();

  router.post(
    "/api/v1/inputs",
    authenticateApi,
    authorize("report.run"),
    express.json({ limit: "1mb" }),
    (req: Request, res: Response) => {
      const parsed = CreateInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw validationError(parsed.error.issues[0]?.message ?? "Invalid input payload.");
      }
      const saved = storePendingInput(req.auth!.userId, parsed.data.rawText, parsed.data.dataType);
      res.status(201).json({
        setRef: saved.setRef,
        count: saved.values.length,
        duplicateCount: saved.duplicateCount,
        invalidCount: saved.invalidCount,
        sample: saved.values.slice(0, 5),
      });
    }
  );

  router.delete("/api/v1/inputs/:ref", authenticateApi, authorize("report.run"), (req: Request, res: Response) => {
    const removed = deletePendingInput(String(req.params.ref), req.auth!.userId);
    res.json({ deleted: removed });
  });

  router.post("/api/v1/executions/:execId/cancel", authenticateApi, (req: Request, res: Response) => {
    const perms = req.auth?.permissions ?? [];
    const canCancelAny = perms.includes("execution.cancel.all") || perms.includes("role.manage");
    if (!perms.includes("report.run") && !canCancelAny) {
      throw authzError("Missing permission: report.run or execution.cancel.all");
    }

    const execId = String(req.params.execId);
    const cancelled = cancelInFlightExecution(execId, req.auth!.userId, canCancelAny);
    if (cancelled) {
      void recordAuditEvent({
        eventCategory: "EXECUTION",
        eventType: "REPORT_EXECUTION_CANCELLED",
        actorUserId: req.auth?.userId ?? null,
        actorUsername: req.auth?.username ?? null,
        targetType: "EXECUTION",
        targetId: execId,
        detail: { privilegedCancel: canCancelAny },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
    }
    res.json({ cancelled });
  });

  return router;
}
