import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import { validationError } from "../../server/domain/errors/AppError.js";
import { buildVisualQuery } from "../../server/domain/visual/queryBuilder.js";
import type { VisualDefinition } from "../../server/domain/visual/schema.js";
import {
  getVisualDraft,
  loadApprovedCatalog,
  runVisualTestPreview,
  saveVisualDraft,
} from "../../server/services/visualReportService.js";
import { TestGridPartial } from "../views/builders/SqlBuilderView.js";
import { VisualBuilderView, VisualSqlPreviewPartial } from "../views/builders/VisualBuilderView.js";

function parseVisualDefBody(body: Record<string, unknown>): VisualDefinition {
  const raw = body.visualDefinitionJson;
  if (typeof raw !== "string" || !raw.trim()) {
    throw validationError("Missing visualDefinitionJson payload");
  }
  try {
    return JSON.parse(raw) as VisualDefinition;
  } catch {
    throw validationError("Invalid visualDefinitionJson payload");
  }
}

export function createVisualBuilderRouter(): Router {
  const router = Router();
  router.use("/reports", authenticatePage, authorize("report.create"));

  router.get("/reports/:reportId/build-visual", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const saved = req.query.saved === "1";
    const stepParam = parseInt(String(req.query.step ?? "1"), 10);
    const initialStep = Number.isFinite(stepParam) && stepParam >= 1 && stepParam <= 6 ? stepParam : 1;
    const draft = await withConnection((conn) => getVisualDraft(conn, reportId));
    res.type("html").send(
      String(
        VisualBuilderView({
          draft,
          saved,
          initialStep,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post(
    "/reports/:reportId/versions/:versionId/visual/preview",
    async (req: Request, res: Response) => {
      try {
        const def = parseVisualDefBody(req.body as Record<string, unknown>);
        const compiled = await withConnection(async (conn) => {
          const { catalog } = await loadApprovedCatalog(conn);
          return buildVisualQuery(def, catalog);
        });
        res.type("html").send(
          String(
            VisualSqlPreviewPartial({
              sql: compiled.sql,
              bindCount: Object.keys(compiled.bindParams).length,
            })
          )
        );
      } catch (err) {
        res.status(200).type("html").send(String(VisualSqlPreviewPartial({ error: safeErrorMessage(err) })));
      }
    }
  );

  router.post(
    "/reports/:reportId/versions/:versionId/visual/test",
    async (req: Request, res: Response) => {
      try {
        const def = parseVisualDefBody(req.body as Record<string, unknown>);
        const result = await withConnection((conn) => runVisualTestPreview(conn, def));
        res.type("html").send(String(TestGridPartial(result)));
      } catch (err) {
        res.status(200).type("html").send(String(TestGridPartial({ error: safeErrorMessage(err) })));
      }
    }
  );

  router.post(
    "/reports/:reportId/versions/:versionId/visual/save",
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const versionId = String(req.params.versionId);
      const def = parseVisualDefBody(req.body as Record<string, unknown>);
      await withConnection((conn) => saveVisualDraft(conn, versionId, def, req.auth?.username));
      setFlashNotification(res, {
        type: "success",
        title: "Visual Draft Saved",
        message: "Report definition and parameters saved.",
      });
      res.redirect(303, `/reports/${encodeURIComponent(reportId)}/build-visual?saved=1&step=6`);
    }
  );

  return router;
}
