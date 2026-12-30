import { Router, type Request, type Response } from "express";
import { withConnection, withReportConnection } from "../../server/db/pool.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import { describeSqlQuery } from "../../server/services/describeService.js";
import { getSqlDraft, saveSqlDraft, runSqlTestPreview } from "../../server/services/sqlReportService.js";
import { listActiveSourceKeys } from "../../server/repositories/dataSourceRepo.js";
import {
  assertVersionBelongsToReport,
  authorizeReportEdit,
  buildReportActor,
} from "../../server/services/reportLifecycleService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { SqlBuilderView, DescribeDiffPartial, TestGridPartial } from "../views/builders/SqlBuilderView.js";

export function createSqlBuilderRouter(): Router {
  const router = Router();
  router.use("/reports", authenticatePage, authorize("report.create"));

  router.get("/reports/:reportId/build-sql", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const saved = req.query.saved === "1";
    const draft = await withConnection(async (conn) => {
      const actor = await buildReportActor(conn, req.auth!);
      return getSqlDraft(conn, reportId, actor);
    });
    res.type("html").send(
      String(SqlBuilderView({ draft, saved, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/reports/:reportId/versions/:versionId/describe", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const versionId = String(req.params.versionId);
    const { sqlText = "", sqlMode = "WRAP" } = req.body as { sqlText?: string; sqlMode?: "WRAP" | "PLACEHOLDER" };
    try {
      const prepared = await withConnection(async (conn) => {
        const actor = await buildReportActor(conn, req.auth!);
        const draft = await getSqlDraft(conn, reportId, actor);
        await assertVersionBelongsToReport(conn, reportId, versionId);
        const sources = await listActiveSourceKeys(conn);
        return { draft, sources };
      });
      const described = await withReportConnection(
        async (rConn) => {
          rConn.callTimeout = 30_000;
          return describeSqlQuery(
            rConn,
            sqlText,
            sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP",
            prepared.draft.columns,
            {
              approvedSources: prepared.sources.qualified,
              approvedUnqualifiedNames: prepared.sources.names,
            }
          );
        },
        { readOnlyTransaction: true }
      );
      void recordAuditEvent({
        eventCategory: "REPORT",
        eventType: "REPORT_PREVIEW_EXECUTED",
        actorUserId: req.auth!.userId,
        actorUsername: req.auth!.username,
        targetType: "REPORT",
        targetId: reportId,
        detail: { mode: "SQL_DESCRIBE", versionId },
      });
      res.type("html").send(String(DescribeDiffPartial({ result: described })));
    } catch (err) {
      res.status(200).type("html").send(String(DescribeDiffPartial({ error: safeErrorMessage(err) })));
    }
  });

  router.post("/reports/:reportId/versions/:versionId/test", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const versionId = String(req.params.versionId);
    const { sqlText = "", sqlMode = "WRAP" } = req.body as { sqlText?: string; sqlMode?: "WRAP" | "PLACEHOLDER" };
    try {
      const sources = await withConnection(async (conn) => {
        const actor = await buildReportActor(conn, req.auth!);
        await authorizeReportEdit(conn, { ...actor, reportId });
        await assertVersionBelongsToReport(conn, reportId, versionId);
        return listActiveSourceKeys(conn);
      });
      const result = await withReportConnection(
        (rConn) =>
          runSqlTestPreview(
            rConn,
            sqlText,
            sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP",
            {},
            {
              reportId,
              versionId,
              actorUsername: req.auth!.username,
              approvedSources: sources.qualified,
              approvedUnqualifiedNames: sources.names,
            }
          ),
        { readOnlyTransaction: true }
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

    const preparedSave = await withConnection(async (conn) => {
      const actor = await buildReportActor(conn, req.auth!);
      const draft = await getSqlDraft(conn, reportId, actor);
      await assertVersionBelongsToReport(conn, reportId, versionId);
      const sources = await listActiveSourceKeys(conn);
      return { actor, draft, sources };
    });

    // Always describe SQL on the sandboxed read-only report pool (never the metadata schema owner)
    const described = await withReportConnection(
      async (rConn) => {
        rConn.callTimeout = 30_000;
        return describeSqlQuery(rConn, sqlText, sqlMode, preparedSave.draft.columns, {
          approvedSources: preparedSave.sources.qualified,
          approvedUnqualifiedNames: preparedSave.sources.names,
        });
      },
      { readOnlyTransaction: true }
    );
    const activeColumns = described.columns
      .filter((c) => c.diffStatus !== "REMOVED")
      .map((c) => ({
        columnKey: c.columnName,
        displayLabel: c.columnName,
        dataxDataType: c.dataxDataType,
      }));

    await withConnection((conn) =>
      saveSqlDraft(conn, {
        reportId,
        versionId,
        sqlText,
        sqlMode,
        columns: activeColumns.length > 0 ? activeColumns : undefined,
        parameters,
        actorUsername: req.auth?.username,
        actor: preparedSave.actor,
      })
    );
    setFlashNotification(res, {
      type: "success",
      title: "SQL Draft Saved",
      message: "Report query and parameters saved.",
    });
    res.redirect(303, `/reports/${encodeURIComponent(reportId)}/build-sql?saved=1`);
  });

  return router;
}
