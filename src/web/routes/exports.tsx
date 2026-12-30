import { Router, type Request, type Response } from "express";
import { withConnection, withReportConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize, isDataAdminPermissions } from "../../server/middleware/authenticate.js";
import {
  createExportRequest,
  peekExportRequest,
  consumeExportRequest,
  verifyDownloadToken,
  consumeDownloadTokenPersistent,
  type ExportTokenPayload,
} from "../../server/services/downloadToken.js";
import { validationError } from "../../server/domain/errors/AppError.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { getLogger } from "../../server/config/logger.js";
import { prepareReportExport, streamPreparedExport } from "../../server/services/exportService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "../../server/services/reportLifecycleService.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import { ConcurrencySemaphore } from "../../server/services/semaphore.js";
import { getEnv } from "../../server/config/env.js";
import { AppShell } from "../views/layouts/AppShell.js";
import { ErrorState, SurfacePanel } from "../views/components/Primitives.js";
import { esc } from "../views/html.js";
import { validateAndNormalizeFilterTree } from "../../server/domain/filters/filterTree.js";
import { parseFormFilterTree } from "./runner.js";
import { uuidToRaw } from "../../server/db/raw.js";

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
      const isAdmin = isDataAdminPermissions(req.auth?.permissions);
      const body = req.body as Record<string, unknown>;

      const rawCols = body.selectedColumns;
      const selectedColumns = Array.isArray(rawCols)
        ? rawCols.map(String)
        : typeof rawCols === "string"
          ? [rawCols]
          : undefined;

      const rawFmt = String(req.query.format ?? body.format ?? "xlsx").toLowerCase();
      if (rawFmt !== "xlsx" && rawFmt !== "csv" && rawFmt !== "json") {
        throw validationError(`Unsupported export format "${rawFmt}". Allowed formats: xlsx, csv, json.`);
      }
      const format: "xlsx" | "csv" | "json" = rawFmt;

      const rawTree = parseFormFilterTree(body);
      const { settings, normalizedTree } = await withConnection(async (conn) => {
        const roleIds = isAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
        await authorizeReportAccess(
          conn,
          { reportId, userId: req.auth!.userId, roleIds, isAdmin, requiredGrant: "canExport" },
          []
        );
        const s = await reportRepo.getReportSettings(conn, reportId);
        const ffRes = await conn.execute<{ FIELD_KEY: string; IS_SENSITIVE?: string | null }>(
          `SELECT ff.FIELD_KEY, ff.IS_SENSITIVE
           FROM DZ_REPORT_FILTER_FIELDS ff
           JOIN DZ_REPORTS r ON r.CURRENT_VERSION_ID = ff.VERSION_ID
           WHERE r.REPORT_ID = :1`,
          [uuidToRaw(reportId)]
        );
        const allowedKeys = new Set(
          (ffRes.rows ?? []).filter((f) => isAdmin || f.IS_SENSITIVE !== "Y").map((f) => f.FIELD_KEY)
        );
        const normalized = validateAndNormalizeFilterTree(rawTree, allowedKeys, {
          maxDepth: env.MAX_FILTER_DEPTH,
          maxNodes: env.MAX_FILTER_NODES,
        });
        return { settings: s, normalizedTree: normalized };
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

      const downloadId = createExportRequest({
        reportId,
        userId: req.auth!.userId,
        username: req.auth!.username,
        isAdmin,
        selectedColumns,
        filterTree: normalizedTree,
        parameters:
          body.parameters && typeof body.parameters === "object"
            ? (body.parameters as Record<string, unknown>)
            : {},
        format,
      });

      const downloadUrl = `/exports/download?id=${encodeURIComponent(downloadId)}`;
      if (req.headers["hx-request"]) {
        res.setHeader("HX-Redirect", downloadUrl);
        res.status(200).end();
        return;
      }
      res.json({ downloadUrl });
    }
  );

  router.get("/exports/download", authenticatePage, authorize("report.run"), async (req: Request, res: Response) => {
    const idParam = typeof req.query.id === "string" ? req.query.id : "";
    const tokenParam = typeof req.query.token === "string" ? req.query.token : "";

    let initialPayload: ExportTokenPayload | null = null;
    let verifiedJwt: ReturnType<typeof verifyDownloadToken> = null;
    if (idParam) {
      initialPayload = peekExportRequest(idParam, req.auth!.userId);
    } else if (tokenParam) {
      verifiedJwt = verifyDownloadToken(tokenParam);
      if (verifiedJwt && verifiedJwt.payload.userId === req.auth!.userId) {
        initialPayload = verifiedJwt.payload;
      }
    }

    if (!initialPayload) {
      res.status(400).type("html").send(renderExportErrorHtml("Invalid or expired download link.", undefined, req.id));
      return;
    }

    // Recompute live privileges at download time (never trust stale isAdmin baked into token/payload)
    const activePayload: ExportTokenPayload = {
      ...initialPayload,
      isAdmin: isDataAdminPermissions(req.auth?.permissions),
    };

    let headersSent = false;
    try {
      await exportSemaphore.acquire();
      try {
        if (idParam) {
          const consumed = consumeExportRequest(idParam, req.auth!.userId);
          if (!consumed) {
            res.status(400).type("html").send(renderExportErrorHtml("Invalid or expired download link.", undefined, req.id));
            return;
          }
        }
        const prepared = await withConnection(async (conn) => {
          if (verifiedJwt) {
            const ok = await consumeDownloadTokenPersistent(conn, verifiedJwt.jti, verifiedJwt.expiresAt);
            if (!ok) return null;
          }
          return prepareReportExport(conn, activePayload);
        });
        if (!prepared) {
          res.status(400).type("html").send(renderExportErrorHtml("Invalid or expired download link.", undefined, req.id));
          return;
        }
        const exportResult = await withReportConnection((rConn) =>
          streamPreparedExport(rConn, prepared, activePayload, res, (filename) => {
            headersSent = true;
            const contentType =
              activePayload.format === "csv"
                ? "text/csv; charset=utf-8"
                : activePayload.format === "json"
                  ? "application/json; charset=utf-8"
                  : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            res.setHeader("Content-Type", contentType);
            res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
            res.setHeader("Cache-Control", "no-store");
          })
        );
        if (!exportResult.aborted) {
          void recordAuditEvent({
            eventCategory: "EXPORT",
            eventType: "REPORT_EXPORTED",
            actorUserId: req.auth?.userId,
            actorUsername: req.auth?.username,
            targetType: "REPORT",
            targetId: activePayload.reportId,
            targetLabel: exportResult.reportCode,
            detail: {
              format: activePayload.format ?? "xlsx",
              rowCount: exportResult.rowCount,
              truncated: exportResult.truncated,
              inputFile: exportResult.inputFile,
              outputFile: exportResult.outputFile,
            },
            requestId: req.id ? String(req.id) : null,
            ipAddress: req.ip ?? null,
          });
        }
      } finally {
        exportSemaphore.release();
      }
    } catch (err) {
      getLogger().error({ err, requestId: req.id, reportId: activePayload.reportId }, "Export failed");
      void recordAuditEvent({
        eventCategory: "EXPORT",
        eventType: "REPORT_EXPORT_FAILED",
        outcome: "ERROR",
        actorUserId: req.auth?.userId,
        actorUsername: req.auth?.username,
        targetType: "REPORT",
        targetId: activePayload.reportId,
        detail: { format: activePayload.format ?? "xlsx", error: safeErrorMessage(err, true) },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
      if (!headersSent) {
        const msg = safeErrorMessage(err);
        const status = (err as { statusCode?: number }).statusCode ?? 500;
        res.status(status).type("html").send(renderExportErrorHtml(msg, activePayload.reportId, req.id));
      } else {
        res.destroy();
      }
    }
  });

  return router;
}
