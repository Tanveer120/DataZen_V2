import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import { setFlashNotification } from "../../server/middleware/flash.js";
import * as dsRepo from "../../server/repositories/dataSourceRepo.js";
import * as dsService from "../../server/services/dataSourceService.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import * as adminRepo from "../../server/repositories/adminIdentityRepo.js";
import * as lifecycleService from "../../server/services/reportLifecycleService.js";
import { AdminDataSourcesView, AdminReportsView, AdminReportDetailView } from "../views/admin/AdminReportsViews.js";

export function createAdminReportsRouter(): Router {
  const router = Router();
  router.use("/admin", authenticatePage, authorize("admin.surface"));

  router.get("/admin/datasources", authorize("datasource.manage"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const data = await withConnection(async (conn) => {
      const [registered, available] = await Promise.all([
        dsRepo.listRegistered(conn),
        dsRepo.listAvailableObjects(conn),
      ]);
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
    const result = await withConnection((conn) => dsService.reintrospectDataSource(conn, String(req.params.id)));
    setFlashNotification(res, {
      type: "success",
      title: "Re-Introspection Complete",
      message: `${result.total} columns synced (+${result.added.length} added, -${result.removed.length} removed).`,
    });
    res.redirect(303, "/admin/datasources");
  });

  router.get("/admin/reports", authorize("report.create"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reports = await withConnection((conn) => reportRepo.listReportsWithDetails(conn, { publishedOnly: false }));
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
    res.redirect(303, `/admin/reports/${encodeURIComponent(reportId)}`);
  });

  router.get("/admin/reports/:reportId", authorize("report.create"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const data = await withConnection(async (conn) => {
      const [versions, permissions, rolesData, users, settings] = await Promise.all([
        reportRepo.listVersions(conn, reportId),
        reportRepo.listReportPermissions(conn, reportId),
        adminRepo.listRolesAndPermissions(conn),
        adminRepo.listUsers(conn),
        reportRepo.getReportSettings(conn, reportId),
      ]);
      return {
        versions,
        permissions,
        roles: rolesData.roles,
        users,
        allowedExports: settings.allowedExports,
        allowedVisualizations: settings.allowedVisualizations,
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
      await withConnection(async (conn) => {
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
        await reportRepo.deleteReportPermission(conn, reportId, permissionId);
        await conn.commit();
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
      };
      const toArr = (v: string | string[] | undefined): string[] =>
        Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : [];

      await withConnection(async (conn) => {
        await reportRepo.updateReportSettings(conn, {
          reportId,
          allowedExports: toArr(body.allowedExports),
          allowedVisualizations: toArr(body.allowedVisualizations),
        });
        await conn.commit();
      });
      setFlashNotification(res, {
        type: "success",
        title: "Report Controls Saved",
        message: "Allowed export formats and visualizations updated.",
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
      const created = await withConnection((conn) =>
        lifecycleService.clonePublishedToDraft(conn, reportId, req.auth!.username, sourceVersionId)
      );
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
      await withConnection((conn) => lifecycleService.publishVersion(conn, reportId, versionId, req.auth!.username));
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
