import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import * as dsRepo from "../../server/repositories/dataSourceRepo.js";
import * as dsService from "../../server/services/dataSourceService.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import * as adminRepo from "../../server/repositories/adminIdentityRepo.js";
import * as lifecycleService from "../../server/services/reportLifecycleService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { AdminDataSourcesView, AdminReportsView, AdminReportDetailView } from "../views/admin/AdminReportsViews.js";

export function createAdminReportsRouter(): Router {
  const router = Router();
  router.use("/admin", authenticatePage, authorize("admin.surface"));

  router.get("/admin/datasources", authorize("datasource.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const data = await withConnection(async (conn) => {
      const registered = await dsRepo.listRegistered(conn);
      const available = await dsRepo.listAvailableObjects(conn);
      return { registered, available };
    });
    res.type("html").send(
      String(AdminDataSourcesView({ ...data, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/datasources", authorize("datasource.manage"), async (req: Request, res: Response) => {
    const { objectRef, displayName } = req.body as { objectRef: string; displayName: string };
    const [oracleOwner = "", oracleName = ""] = String(objectRef ?? "").split(".");
    const created = await withConnection((conn) =>
      dsService.registerDataSource(conn, {
        oracleOwner,
        oracleName,
        displayName,
        actorUsername: req.auth!.username,
      })
    );
    setFlashNotification(res, {
      type: "success",
      title: "Data Source Registered",
      message: `${displayName.trim() || oracleName} introspected (${created.columnCount} columns).`,
    });
    res.redirect(303, "/admin/datasources");
  });

  router.post("/admin/datasources/:id/reintrospect", authorize("datasource.manage"), async (req: Request, res: Response) => {
    const result = await withConnection((conn) =>
      dsService.reintrospectDataSource(conn, String(req.params.id), req.auth!.username)
    );
    setFlashNotification(res, {
      type: "success",
      title: "Re-Introspection Complete",
      message: `${result.total} columns synced (+${result.added.length} added, -${result.removed.length} removed).`,
    });
    res.redirect(303, "/admin/datasources");
  });

  router.get("/admin/reports", authorize("report.create"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reports = await withConnection(async (conn) => {
      const actor = await lifecycleService.buildReportActor(conn, req.auth!);
      return reportRepo.listReportsWithDetails(conn, {
        publishedOnly: false,
        viewer: { ...actor, editOnly: true },
      });
    });
    res.type("html").send(
      String(AdminReportsView({ reports, csrfToken: req.auth?.csrfToken, username: req.auth?.displayName }))
    );
  });

  router.post("/admin/reports", authorize("report.create"), async (req: Request, res: Response) => {
    const { reportName, reportCode, reportMode } = req.body as {
      reportName: string;
      reportCode: string;
      reportMode: "VISUAL" | "SQL";
    };
    const { reportId } = await withConnection(async (conn) => {
      const created = await reportRepo.createReportWithDraft(conn, {
        reportCode,
        reportName,
        reportMode: reportMode === "SQL" ? "SQL" : "VISUAL",
        ownerUserId: req.auth!.userId,
        createdBy: req.auth!.username,
      });
      await conn.commit();
      return created;
    });
    await recordAuditEvent({
      eventCategory: "REPORT",
      eventType: "REPORT_CREATED",
      actorUserId: req.auth?.userId ?? null,
      actorUsername: req.auth?.username ?? null,
      targetType: "REPORT",
      targetId: reportId,
      targetLabel: reportCode,
      detail: { reportName, reportMode: reportMode === "SQL" ? "SQL" : "VISUAL" },
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
    });
    res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
  });

  router.get("/admin/reports/:reportId", authorize("report.create"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const canManagePerms = (req.auth?.permissions ?? []).includes("report.permission.manage");
    const data = await withConnection(async (conn) => {
      const actor = await lifecycleService.buildReportActor(conn, req.auth!);
      await lifecycleService.authorizeReportEdit(conn, { ...actor, reportId });
      const versions = await reportRepo.listVersions(conn, reportId);
      const permissions = await reportRepo.listReportPermissions(conn, reportId);
      const rolesData = canManagePerms ? await adminRepo.listRolesAndPermissions(conn) : { roles: [] };
      const users = canManagePerms ? await adminRepo.listUsers(conn) : [];
      const settings = await reportRepo.getReportSettings(conn, reportId);
      return {
        versions,
        permissions,
        roles: rolesData.roles,
        users,
        allowedExports: settings.allowedExports,
        allowedVisualizations: settings.allowedVisualizations,
        isRestricted: settings.isRestricted,
      };
    });
    res.type("html").send(
      String(
        AdminReportDetailView({
          reportId,
          ...data,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post(
    "/admin/reports/:reportId/permissions",
    authorize("report.permission.manage"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const body = req.body as {
        granteeType?: string;
        roleId?: string;
        userId?: string;
        canRun?: string;
        canExport?: string;
        canEdit?: string;
      };
      const granteeType = body.granteeType === "USER" ? "USER" : "ROLE";
      const granteeId = granteeType === "USER" ? String(body.userId ?? "") : String(body.roleId ?? "");
      const hasAccessAll = (req.auth?.permissions ?? []).includes("report.access.all") || (req.auth?.permissions ?? []).includes("role.manage");
      await withConnection(async (conn) => {
        const actor = await lifecycleService.buildReportActor(conn, req.auth!);
        await lifecycleService.authorizeReportEdit(conn, { ...actor, reportId });
        if (!hasAccessAll) {
          const meta = await reportRepo.getReportAccessMeta(conn, reportId);
          if (meta?.isRestricted && meta.ownerUserId !== req.auth!.userId) {
            await lifecycleService.authorizeReportAccess(
              conn,
              { reportId, userId: req.auth!.userId, roleIds: actor.roleIds, isAdmin: false, requiredGrant: "canRun" },
              []
            );
          }
        }
        await reportRepo.upsertReportPermission(conn, {
          reportId,
          granteeType,
          granteeId,
          canRun: body.canRun === "on" || body.canRun === "true",
          canExport: body.canExport === "on" || body.canExport === "true",
          canEdit: body.canEdit === "on" || body.canEdit === "true",
          grantedBy: req.auth!.username,
        });
        await conn.commit();
      });
      await recordAuditEvent({
        eventCategory: "ADMIN",
        eventType: "REPORT_PERMISSION_UPDATED",
        actorUserId: req.auth?.userId ?? null,
        actorUsername: req.auth?.username ?? null,
        targetType: "REPORT",
        targetId: reportId,
        detail: {
          action: "granted",
          granteeType,
          granteeId,
          canRun: body.canRun === "on" || body.canRun === "true",
          canExport: body.canExport === "on" || body.canExport === "true",
          canEdit: body.canEdit === "on" || body.canEdit === "true",
        },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
      res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
    }
  );

  router.post(
    "/admin/reports/:reportId/permissions/:permissionId/delete",
    authorize("report.permission.manage"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const permissionId = String(req.params.permissionId);
      await withConnection(async (conn) => {
        const actor = await lifecycleService.buildReportActor(conn, req.auth!);
        await lifecycleService.authorizeReportEdit(conn, { ...actor, reportId });
        await reportRepo.deleteReportPermission(conn, reportId, permissionId);
        await conn.commit();
      });
      await recordAuditEvent({
        eventCategory: "ADMIN",
        eventType: "REPORT_PERMISSION_UPDATED",
        actorUserId: req.auth?.userId ?? null,
        actorUsername: req.auth?.username ?? null,
        targetType: "REPORT",
        targetId: reportId,
        detail: { action: "revoked", permissionId },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
      res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
    }
  );

  router.post(
    "/admin/reports/:reportId/settings",
    authorize("report.create"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const body = req.body as {
        allowedExports?: string | string[];
        allowedVisualizations?: string | string[];
        isRestricted?: string;
      };
      const toArr = (v: string | string[] | undefined): string[] =>
        Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : [];

      const allowedExports = toArr(body.allowedExports);
      const allowedVisualizations = toArr(body.allowedVisualizations);
      const canManagePerms = (req.auth?.permissions ?? []).includes("report.permission.manage");
      const rawRestricted = typeof body.isRestricted === "string" ? body.isRestricted.trim().toLowerCase() : undefined;
      const isRestrictedUpdate: boolean | undefined =
        rawRestricted === "y" || rawRestricted === "on" || rawRestricted === "true"
          ? true
          : rawRestricted === "n" || rawRestricted === "false"
            ? false
            : undefined;

      await withConnection(async (conn) => {
        const actor = await lifecycleService.buildReportActor(conn, req.auth!);
        await lifecycleService.authorizeReportEdit(conn, { ...actor, reportId });
        await reportRepo.updateReportSettings(conn, {
          reportId,
          allowedExports,
          allowedVisualizations,
          // Fail closed: never flip IS_RESTRICTED unless explicitly supplied by a report.permission.manage holder
          isRestricted: canManagePerms ? isRestrictedUpdate : undefined,
        });
        await conn.commit();
      });
      await recordAuditEvent({
        eventCategory: "ADMIN",
        eventType: canManagePerms && isRestrictedUpdate !== undefined ? "REPORT_PERMISSION_UPDATED" : "ADMIN_SETTING_UPDATED",
        actorUserId: req.auth?.userId ?? null,
        actorUsername: req.auth?.username ?? null,
        targetType: "REPORT",
        targetId: reportId,
        detail: {
          allowedExports,
          allowedVisualizations,
          ...(canManagePerms && isRestrictedUpdate !== undefined ? { isRestricted: isRestrictedUpdate } : {}),
        },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
      setFlashNotification(res, {
        type: "success",
        title: "Report Controls Saved",
        message: "Allowed export formats, visualizations, and access mode updated.",
      });
      res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
    }
  );

  router.post(
    "/admin/reports/:reportId/versions/new-draft",
    authorize("report.create"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const sourceVersionId = req.body?.sourceVersionId ? String(req.body.sourceVersionId) : undefined;
      const created = await withConnection(async (conn) => {
        const actor = await lifecycleService.buildReportActor(conn, req.auth!);
        return lifecycleService.clonePublishedToDraft(conn, reportId, req.auth!.username, sourceVersionId, actor);
      });
      setFlashNotification(res, {
        type: "info",
        title: `Draft v${created.versionNumber} Created`,
        message: "You are now editing the new draft version.",
      });
      res.redirect(
        303,
        `/reports/${encodeURIComponent(reportId)}/${created.reportMode === "VISUAL" ? "build-visual" : "build-sql"}`
      );
    }
  );

  router.post(
    "/admin/reports/:reportId/versions/:versionId/publish",
    authorize("report.publish"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const versionId = String(req.params.versionId);
      await withConnection(async (conn) => {
        const actor = await lifecycleService.buildReportActor(conn, req.auth!);
        return lifecycleService.publishVersion(conn, reportId, versionId, req.auth!.username, actor);
      });
      setFlashNotification(res, {
        type: "success",
        title: "Report Published",
        message: "The selected version is now live for authorized users.",
      });
      res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
    }
  );

  return router;
}
