import path from "node:path";
import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import { notFoundError, validationError } from "../../server/domain/errors/AppError.js";
import {
  resolveSafeAuditArtifactPath,
  deleteAuditArtifactsByDateRange,
  cleanupExpiredAuditArtifactsAsync,
} from "../../server/services/executionAuditFiles.js";
import {
  listSettings,
  updateSetting,
  setMaintenanceMode,
  isMaintenanceMode,
  getAuditArtifactRetentionDays,
} from "../../server/services/settingsService.js";
import {
  getAuditEventById,
  listAuditEvents,
  recordAuditEvent,
  type AuditFilter,
} from "../../server/services/auditService.js";
import {
  getExecutionStats,
  getSystemStatus,
  listAllExecutions,
} from "../../server/services/adminOpsService.js";
import {
  AdminAuditView,
  AdminExecutionsView,
  AdminSettingsView,
  AdminSystemView,
  AuditDetailDrawer,
  AuditTablePartial,
} from "../views/admin/AdminOpsViews.js";

function parseAuditFilter(query: Request["query"]): AuditFilter {
  return {
    category: typeof query.category === "string" && query.category ? query.category : undefined,
    outcome: typeof query.outcome === "string" && query.outcome ? query.outcome : undefined,
    actor: typeof query.actor === "string" && query.actor ? query.actor : undefined,
    eventType: typeof query.eventType === "string" && query.eventType ? query.eventType : undefined,
  };
}

export function createAdminOpsRouter(): Router {
  const router = Router();
  router.use("/admin", authenticatePage, authorize("role.manage"));

  router.get("/admin/audit", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const filter = parseAuditFilter(req.query);
    const { events, artifactRetentionDays } = await withConnection(async (conn) => ({
      events: await listAuditEvents(conn, filter),
      artifactRetentionDays: await getAuditArtifactRetentionDays(conn),
    }));
    res.type("html").send(
      String(
        AdminAuditView({
          events,
          filter,
          artifactRetentionDays,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.get("/admin/audit/partial", async (req: Request, res: Response) => {
    const filter = parseAuditFilter(req.query);
    const events = await withConnection((conn) => listAuditEvents(conn, filter));
    res.type("html").send(String(AuditTablePartial({ events })));
  });

  router.get("/admin/audit/artifacts/:filename", (req: Request, res: Response) => {
    const rawName = String(req.params.filename ?? "");
    const resolved = resolveSafeAuditArtifactPath(rawName);
    if (!resolved) {
      throw notFoundError("Audit artifact not found");
    }
    const safeDownloadName = path.basename(resolved).replace(/[^A-Za-z0-9._-]/g, "_");
    void recordAuditEvent({
      eventCategory: "ADMIN",
      eventType: "DATA_SOURCE_BROWSED",
      actorUserId: req.auth?.userId ?? null,
      actorUsername: req.auth?.username ?? null,
      targetType: "AUDIT_ARTIFACT",
      targetLabel: safeDownloadName,
      detail: { action: "artifact_download" },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(resolved);
  });

  router.post("/admin/audit/artifacts/delete-by-date", async (req: Request, res: Response) => {
    const body = req.body as { fromDate?: unknown; toDate?: unknown };
    const fromDate = typeof body.fromDate === "string" ? body.fromDate : "";
    const toDate = typeof body.toDate === "string" ? body.toDate : "";
    const { deletedCount } = deleteAuditArtifactsByDateRange({ fromDate, toDate });
    await recordAuditEvent({
      eventCategory: "ADMIN",
      eventType: "RETENTION_CLEANUP_RUN",
      actorUserId: req.auth?.userId,
      actorUsername: req.auth?.username,
      targetType: "AUDIT_ARTIFACTS",
      targetLabel: `${fromDate || "*"}..${toDate || "*"}`,
      detail: { deletedCount, fromDate, toDate },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    setFlashNotification(res, {
      type: "success",
      title: "Audit Files Deleted",
      message: `Removed ${deletedCount} audit Excel file(s).`,
    });
    res.redirect(303, "/admin/audit");
  });

  router.post("/admin/audit/artifacts/retention", async (req: Request, res: Response) => {
    const retentionDays = String((req.body as { retentionDays?: string }).retentionDays ?? "30").trim();
    if (!/^\d+$/.test(retentionDays)) {
      throw validationError("Retention days must be a non-negative integer (0 to disable, or 1..3650 days).");
    }
    await withConnection((conn) =>
      updateSetting(conn, "AUDIT_ARTIFACT_RETENTION_DAYS", retentionDays, req.auth!.username)
    );
    const numDays = Number.parseInt(retentionDays, 10);
    const expiredDeleted = Number.isSafeInteger(numDays) && numDays > 0 ? await cleanupExpiredAuditArtifactsAsync(numDays) : 0;
    await recordAuditEvent({
      eventCategory: "ADMIN",
      eventType: "ADMIN_SETTING_UPDATED",
      actorUserId: req.auth?.userId,
      actorUsername: req.auth?.username,
      targetType: "SETTING",
      targetId: "AUDIT_ARTIFACT_RETENTION_DAYS",
      targetLabel: "AUDIT_ARTIFACT_RETENTION_DAYS",
      detail: { value: retentionDays, expiredDeleted },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    setFlashNotification(res, {
      type: "success",
      title: "Auto-Delete Retention Saved",
      message:
        numDays === 0
          ? "Automatic deletion of audit files disabled."
          : `Audit files older than ${numDays} day(s) will auto-delete (${expiredDeleted} cleaned now).`,
    });
    res.redirect(303, "/admin/audit");
  });

  router.get("/admin/audit/:eventId", async (req: Request, res: Response) => {
    const event = await withConnection((conn) => getAuditEventById(conn, String(req.params.eventId)));
    if (!event) throw notFoundError("Audit event not found");
    res.type("html").send(String(AuditDetailDrawer({ event })));
  });

  router.get("/admin/executions", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { executions, stats } = await withConnection(async (conn) => ({
      executions: await listAllExecutions(conn, 100),
      stats: await getExecutionStats(conn),
    }));
    res.type("html").send(
      String(
        AdminExecutionsView({
          executions,
          stats,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.get("/admin/settings", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const settings = await withConnection((conn) => listSettings(conn));
    res.type("html").send(
      String(
        AdminSettingsView({
          settings,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/admin/settings", async (req: Request, res: Response) => {
    const { key = "", value = "" } = req.body as { key?: string; value?: string };
    await withConnection(async (conn) => {
      if (String(key) === "MAINTENANCE_MODE") {
        await setMaintenanceMode(conn, String(value).trim() === "true", req.auth!.userId, req.auth!.username);
      } else {
        await updateSetting(conn, String(key), String(value), req.auth!.username);
      }
    });
    await recordAuditEvent({
      eventCategory: "ADMIN",
      eventType: "ADMIN_SETTING_UPDATED",
      actorUserId: req.auth?.userId,
      actorUsername: req.auth?.username,
      targetType: "SETTING",
      targetId: String(key),
      targetLabel: String(key),
      detail: { value: String(value) },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    setFlashNotification(res, {
      type: "success",
      title: "Setting Updated",
      message: `${String(key)} has been saved.`,
    });
    res.redirect(303, "/admin/settings");
  });

  router.get("/admin/system", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const status = await withConnection((conn) => getSystemStatus(conn));
    res.type("html").send(
      String(
        AdminSystemView({
          status,
          maintenanceMode: isMaintenanceMode(),
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/admin/system/maintenance", async (req: Request, res: Response) => {
    const enabled = String((req.body as { enabled?: string }).enabled ?? "") === "true";
    const { revokedCount } = await withConnection((conn) =>
      setMaintenanceMode(conn, enabled, req.auth!.userId, req.auth!.username)
    );
    await recordAuditEvent({
      eventCategory: "ADMIN",
      eventType: "ADMIN_SETTING_UPDATED",
      actorUserId: req.auth?.userId,
      actorUsername: req.auth?.username,
      targetType: "SETTING",
      targetId: "MAINTENANCE_MODE",
      targetLabel: "MAINTENANCE_MODE",
      detail: { enabled, revokedCount },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    setFlashNotification(res, {
      type: enabled ? "warn" : "success",
      title: enabled ? "Maintenance Mode Enabled" : "Maintenance Mode Disabled",
      message: enabled
        ? "All non-admin sessions were revoked and only admins can sign in."
        : "DataZen is back online for all users.",
    });
    res.redirect(303, "/admin/system");
  });

  return router;
}
