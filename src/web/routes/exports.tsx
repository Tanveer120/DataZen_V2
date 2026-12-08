import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize, isAdminPermissions } from "../../server/middleware/authenticate.js";
import { generateDownloadToken, consumeDownloadToken } from "../../server/services/downloadToken.js";
import { prepareAndStreamExport } from "../../server/services/exportService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "../../server/services/reportLifecycleService.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import { ConcurrencySemaphore } from "../../server/services/semaphore.js";
import { getEnv } from "../../server/config/env.js";
import { AppShell } from "../views/layouts/AppShell.js";
import { ErrorState, SurfacePanel } from "../views/components/Primitives.js";
import { esc } from "../views/html.js";
import type { FilterGroup, FilterCondition } from "../../server/domain/filters/filterTree.js";
import type { OperatorCode } from "../../server/domain/operators/catalogue.js";

function parseFormFilterTree(body: Record<string, unknown>): FilterGroup | null {
  const logic = body.filterLogic === "OR" ? "OR" : "AND";
  const rawFilters = body.filters;
  const items: Array<{ fieldKey?: string; operator?: string; value?: unknown; value2?: unknown }> = Array.isArray(rawFilters)
    ? rawFilters
    : rawFilters && typeof rawFilters === "object"
      ? Object.values(rawFilters as Record<string, Record<string, unknown>>)
      : [];

  const children: FilterCondition[] = items
    .filter((f) => typeof f?.fieldKey === "string" && f.fieldKey.length > 0)
    .map((f) => ({
      type: "condition",
      fieldKey: String(f.fieldKey),
      operator: (f.operator as OperatorCode) ?? "EQ",
      value: f.value,
      value2: f.value2,
    }));

  return children.length > 0 ? { type: "group", logic, children } : null;
}

export function renderExportErrorHtml(message: string, reportId?: string, requestId?: string): string {
  return String(
    AppShell({
      title: "Export Failed",
      children: SurfacePanel({
        title: "Excel Export Failed",
        children: (
          <div class="space-y-4">
            {ErrorState({ message, requestId })}
            {reportId ? (
              <a
                href={`/reports/${esc(reportId)}/run`}
                class="inline-block px-3 py-1.5 rounded bg-[var(--accent-600)] text-white text-xs font-medium"
              >
                Back to Report Runner
              </a>
            ) : (
              <a href="/reports" class="inline-block px-3 py-1.5 rounded border border-[var(--border-strong)] text-xs">
                Back to Report Library
              </a>
            )}
          </div>
        ),
      }),
    })
  );
}

export function createExportsRouter(): Router {
  const router = Router();
  const env = getEnv();
  const exportSemaphore = new ConcurrencySemaphore(env.MAX_CONCURRENT_EXPORTS, 5000);

  router.post(
    "/reports/:reportId/export",
    authenticatePage,
    authorize("report.run"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const isAdmin = isAdminPermissions(req.auth?.permissions);
      const body = req.body as Record<string, unknown>;

      const rawCols = body.selectedColumns;
      const selectedColumns = Array.isArray(rawCols)
        ? rawCols.map(String)
        : typeof rawCols === "string"
          ? [rawCols]
          : undefined;

      const rawFmt = String(req.query.format ?? body.format ?? "xlsx").toLowerCase();
      const format = rawFmt === "csv" ? "csv" : rawFmt === "json" ? "json" : "xlsx";

      const settings = await withConnection(async (conn) => {
        const roleIds = isAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
        await authorizeReportAccess(
          conn,
          { reportId, userId: req.auth!.userId, roleIds, isAdmin, requiredGrant: "canExport" },
          []
        );
        return reportRepo.getReportSettings(conn, reportId);
      });
      if (!settings.allowedExports.includes(format)) {
        const msg = `${format.toUpperCase()} export is not enabled for this report.`;
        if (req.headers["hx-request"]) {
          res.status(403).type("html").send(renderExportErrorHtml(msg, reportId, req.id));
          return;
        }
        res.status(403).json({ error: { code: "FORBIDDEN", message: msg } });
        return;
      }

      const token = generateDownloadToken({
        reportId,
        userId: req.auth!.userId,
        username: req.auth!.username,
        isAdmin,
        selectedColumns,
        filterTree: parseFormFilterTree(body),
        parameters:
          body.parameters && typeof body.parameters === "object"
            ? (body.parameters as Record<string, unknown>)
            : {},
        format,
      });

      const downloadUrl = `/exports/download?token=${encodeURIComponent(token)}`;
      if (req.headers["hx-request"]) {
        res.setHeader("HX-Redirect", downloadUrl);
        res.status(200).end();
        return;
      }
      res.json({ downloadUrl });
    }
  );

  router.get("/exports/download", authenticatePage, async (req: Request, res: Response) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const payload = consumeDownloadToken(token);
    if (!payload || payload.userId !== req.auth!.userId) {
      res.status(400).type("html").send(renderExportErrorHtml("Invalid or expired download token.", undefined, req.id));
      return;
    }

    let headersSent = false;
    try {
      await exportSemaphore.acquire();
      try {
        const exportResult = await withConnection((conn) =>
          prepareAndStreamExport(conn, payload, res, (filename) => {
            headersSent = true;
            const contentType =
              payload.format === "csv"
                ? "text/csv; charset=utf-8"
                : payload.format === "json"
                  ? "application/json; charset=utf-8"
                  : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            res.setHeader("Content-Type", contentType);
            res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
            res.setHeader("Cache-Control", "no-store");
          })
        );
        void recordAuditEvent({
          eventCategory: "EXPORT",
          eventType: "REPORT_EXPORTED",
          actorUserId: req.auth?.userId,
          actorUsername: req.auth?.username,
          targetType: "REPORT",
          targetId: payload.reportId,
          targetLabel: exportResult.reportCode,
          detail: {
            format: payload.format ?? "xlsx",
            rowCount: exportResult.rowCount,
            truncated: exportResult.truncated,
            inputFile: exportResult.inputFile,
            outputFile: exportResult.outputFile,
          },
          requestId: req.id ? String(req.id) : null,
          ipAddress: req.ip ?? null,
        });
      } finally {
        exportSemaphore.release();
      }
    } catch (err) {
      if (!headersSent) {
        const msg = err instanceof Error ? err.message : "Export failed";
        const status = (err as { statusCode?: number }).statusCode ?? 500;
        res.status(status).type("html").send(renderExportErrorHtml(msg, payload.reportId, req.id));
      } else {
        res.destroy();
      }
    }
  });

  return router;
}
