import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { rawToUuid, uuidToRaw } from "../../server/db/raw.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import { buildReportActor } from "../../server/services/reportLifecycleService.js";
import { BuilderSelectView } from "../views/reports/BuilderSelectView.js";
import { ReportLibraryView } from "../views/reports/ReportLibraryView.js";

export function createReportsRouter(): Router {
  const router = Router();
  router.use("/reports", authenticatePage, authorize("report.run"));

  router.get("/reports", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const category = typeof req.query.category === "string" ? req.query.category : "";
    const favoritesOnly = req.query.favorites === "1";
    const perms = req.auth?.permissions ?? [];
    const canCreate = perms.includes("report.create");
    const canManageAdmin = perms.includes("admin.surface");

    const { reports, favoriteIds, categories } = await withConnection(async (conn) => {
      const actor = await buildReportActor(conn, req.auth!);
      const visibleReports = await reportRepo.listReportsWithDetails(conn, {
        search,
        publishedOnly: !canCreate,
        category: category || undefined,
        favoriteUserId: favoritesOnly ? req.auth!.userId : undefined,
        viewer: {
          ...actor,
          draftScopeOnly: canCreate,
        },
      });
      const favRes = await conn.execute<{ REPORT_ID: Buffer }>(
        `SELECT REPORT_ID FROM DZ_REPORT_FAVORITES WHERE USER_ID = :1`,
        [uuidToRaw(req.auth!.userId)]
      );
      const catRes = await conn.execute<{ CATEGORY_NAME: string }>(
        `SELECT DISTINCT CATEGORY_NAME FROM DZ_REPORT_CATEGORIES ORDER BY CATEGORY_NAME`
      );
      const favSet = new Set((favRes.rows ?? []).map((r) => rawToUuid(r.REPORT_ID)));
      const catNames = [...new Set((catRes.rows ?? []).map((c) => c.CATEGORY_NAME).filter(Boolean))];
      return { reports: visibleReports, favoriteIds: favSet, categories: catNames };
    });

    res.type("html").send(
      String(
        ReportLibraryView({
          reports,
          canCreate,
          canManageAdmin,
          search,
          category,
          categories,
          favoritesOnly,
          favoriteIds,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.get("/reports/new", authorize("report.create"), (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.type("html").send(
      String(
        BuilderSelectView({
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/reports/new", authorize("report.create"), async (req: Request, res: Response) => {
    const {
      reportName = "",
      reportCode = "",
      description = "",
      reportMode = "VISUAL",
    } = req.body as {
      reportName?: string;
      reportCode?: string;
      description?: string;
      reportMode?: string;
    };

    try {
      const mode = reportMode === "SQL" ? "SQL" : "VISUAL";
      const { reportId } = await withConnection(async (conn) => {
        const created = await reportRepo.createReportWithDraft(conn, {
          reportName: reportName.trim(),
          reportCode: reportCode.trim().toUpperCase(),
          description: description.trim() || undefined,
          ownerUserId: req.auth!.userId,
          createdBy: req.auth!.username,
          reportMode: mode,
        });
        await conn.commit();
        return created;
      });
      res.redirect(
        303,
        `/reports/${encodeURIComponent(reportId)}/${mode === "VISUAL" ? "build-visual" : "build-sql"}`
      );
    } catch (err) {
      res.status(400).type("html").send(
        String(
          BuilderSelectView({
            csrfToken: req.auth?.csrfToken,
            username: req.auth?.displayName,
            error: safeErrorMessage(err),
          })
        )
      );
    }
  });

  return router;
}
