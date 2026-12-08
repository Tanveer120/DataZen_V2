import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import { describeSqlQuery } from "../../server/services/describeService.js";
import { getSqlDraft, saveSqlDraft, runSqlTestPreview } from "../../server/services/sqlReportService.js";
import { SqlBuilderView, DescribeDiffPartial, TestGridPartial } from "../views/builders/SqlBuilderView.js";

export function createSqlBuilderRouter(): Router {
  const router = Router();
  router.use("/reports", authenticatePage, authorize("report.create"));

  router.get("/reports/:reportId/build-sql", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const saved = req.query.saved === "1";
    const draft = await withConnection((conn) => getSqlDraft(conn, reportId));
    res.type("html").send(
      String(SqlBuilderView({ draft, saved, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/reports/:reportId/versions/:versionId/describe", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const { sqlText = "", sqlMode = "WRAP" } = req.body as { sqlText?: string; sqlMode?: "WRAP" | "PLACEHOLDER" };
    try {
      const result = await withConnection(async (conn) => {
        const draft = await getSqlDraft(conn, reportId);
        return describeSqlQuery(conn, sqlText, sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP", draft.columns);
      });
      res.type("html").send(String(DescribeDiffPartial({ result })));
    } catch (err) {
      res.status(200).type("html").send(String(DescribeDiffPartial({ error: (err as Error).message })));
    }
  });

  router.post("/reports/:reportId/versions/:versionId/test", async (req: Request, res: Response) => {
    const { sqlText = "", sqlMode = "WRAP" } = req.body as { sqlText?: string; sqlMode?: "WRAP" | "PLACEHOLDER" };
    try {
      const result = await withConnection((conn) =>
        runSqlTestPreview(conn, sqlText, sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP")
      );
      res.type("html").send(String(TestGridPartial(result)));
    } catch (err) {
      res.status(200).type("html").send(String(TestGridPartial({ error: safeErrorMessage(err) })));
    }
  });

  router.post("/reports/:reportId/versions/:versionId/sql/save", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const versionId = String(req.params.versionId);
    const body = req.body as Record<string, unknown>;
    const sqlText = String(body.sqlText ?? "");
    const sqlMode = body.sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP";

    const rawParams = body.parameters;
    const paramItems: Array<Record<string, unknown>> = Array.isArray(rawParams)
      ? rawParams
      : rawParams && typeof rawParams === "object"
        ? Object.values(rawParams as Record<string, Record<string, unknown>>)
        : [];

    const parameters = paramItems
      .filter((p) => typeof p?.paramName === "string" && p.paramName.trim().length > 0)
      .map((p) => {
        const dt = String(p.dataxDataType ?? "TEXT").toUpperCase();
        return {
          paramName: String(p.paramName).trim(),
          displayLabel: String(p.displayLabel ?? p.paramName).trim(),
          dataxDataType: (dt === "NUMBER" || dt === "DATE" || dt === "CLOB" ? dt : "TEXT") as
            | "TEXT"
            | "NUMBER"
            | "DATE"
            | "CLOB",
          isRequired: p.isRequired === "on" || p.isRequired === "true" || p.isRequired === true,
          isMultiValue: p.isMultiValue === "on" || p.isMultiValue === "true" || p.isMultiValue === true,
          defaultValue: typeof p.defaultValue === "string" && p.defaultValue.trim() ? p.defaultValue.trim() : null,
        };
      });

    await withConnection(async (conn) => {
      let columns: Array<{ columnKey: string; displayLabel: string; dataxDataType: "TEXT" | "NUMBER" | "DATE" | "CLOB" }> | undefined;
      try {
        const draft = await getSqlDraft(conn, reportId);
        const described = await describeSqlQuery(conn, sqlText, sqlMode, draft.columns);
        if (described.columns.length > 0) {
          columns = described.columns.map((c) => ({
            columnKey: c.columnName,
            displayLabel: c.columnName,
            dataxDataType: c.dataxDataType,
          }));
        }
      } catch {
        // Proceed with saving SQL and parameters even if describe fails
      }
      await saveSqlDraft(conn, {
        versionId,
        sqlText,
        sqlMode,
        columns,
        parameters,
        actorUsername: req.auth?.username,
      });
    });
    setFlashNotification(res, {
      type: "success",
      title: "SQL Draft Saved",
      message: "Report query and parameters saved.",
    });
    res.redirect(303, `/reports/${encodeURIComponent(reportId)}/build-sql?saved=1`);
  });

  return router;
}
