import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import { rawToUuid, uuidToRaw } from "../../server/db/raw.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import { getUserEffectiveRoleIds } from "../../server/services/reportLifecycleService.js";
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
    const canCreate = (req.auth?.permissions ?? []).includes("report.create");
    const isAdmin = (req.auth?.permissions ?? []).includes("role.manage");

    const { reports, favoriteIds, categories } = await withConnection(async (conn) => {
      const allReports = await reportRepo.listReportsWithDetails(conn, {
        search,
        publishedOnly: !canCreate,
      });
      const roleIds = isAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
      const visibleReports = await reportRepo.filterVisibleReportsForUser(conn, allReports, {
        userId: req.auth!.userId,
        roleIds,
        isAdmin,
      });
      const favRes = await conn.execute<{ REPORT_ID: Buffer }>(
        `SELECT REPORT_ID FROM DZ_REPORT_FAVORITES WHERE USER_ID = :1`,
        [uuidToRaw(req.auth!.userId)]
      );
      const favSet = new Set((favRes.rows ?? []).map((r) => rawToUuid(r.REPORT_ID)));
      const catNames = [...new Set(visibleReports.map((r) => r.categoryName).filter(Boolean) as string[])].sort();
      return { reports: visibleReports, favoriteIds: favSet, categories: catNames };
    });

    const filtered = reports.filter((r) => {
      if (category && r.categoryName !== category) return false;
      if (favoritesOnly && !favoriteIds.has(r.reportId)) return false;
      return true;
    });

    res.type("html").send(
      String(
        ReportLibraryView({
          reports: filtered,
          canCreate,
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
