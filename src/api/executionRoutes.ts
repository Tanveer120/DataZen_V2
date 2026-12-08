import { Router, type Request, type Response } from "express";
import express from "express";
import { authenticateApi, authorize } from "../server/middleware/authenticate.js";
import { storePendingInput, deletePendingInput } from "../server/services/inputService.js";
import { cancelInFlightExecution } from "../server/services/executionTracker.js";
import type { DataxDataType } from "../server/repositories/dataSourceRepo.js";

export function createExecutionApiRouter(): Router {
  const router = Router();

  router.post(
    "/api/v1/inputs",
    authenticateApi,
    authorize("report.run"),
    express.json({ limit: "5mb" }),
    (req: Request, res: Response) => {
      const { rawText = "", dataType = "TEXT" } = req.body as { rawText?: string; dataType?: DataxDataType };
      const saved = storePendingInput(req.auth!.userId, rawText, dataType);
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
    const canCancelAny = (req.auth?.permissions ?? []).includes("execution.view.all");
    const cancelled = cancelInFlightExecution(String(req.params.execId), req.auth!.userId, canCancelAny);
    res.json({ cancelled });
  });

  return router;
}
