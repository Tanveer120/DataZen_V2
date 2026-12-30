import { Router, type Request, type Response } from "express";
import { withConnection, withReportConnection } from "../../server/db/pool.js";
import { renderSvgChartHtml, type ChartViewMode } from "../../server/domain/charts/svgChart.js";
import { authenticatePage, authorize, isDataAdminPermissions } from "../../server/middleware/authenticate.js";
import { AppError, authzError, notFoundError } from "../../server/domain/errors/AppError.js";
import { formatCellValue } from "../../server/domain/dates/dateFormat.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import * as reportRepo from "../../server/repositories/reportRepo.js";
import { getUserEffectiveRoleIds } from "../../server/services/reportLifecycleService.js";
import {
  prepareUserReportExecution,
  executePreparedUserReport,
  recordUserReportExecutionOutcome,
} from "../../server/services/runnerService.js";
import {
  addCardToDashboard,
  createDashboard,
  getDashboardWithCards,
  listDashboards,
  removeCardFromDashboard,
} from "../../server/services/dashboardService.js";
import { DashboardDetailView, DashboardsListView } from "../views/dashboards/DashboardsView.js";
import { esc } from "../views/html.js";

export function createDashboardsRouter(): Router {
  const router = Router();
  router.use("/dashboards", authenticatePage, authorize("admin.surface", "report.run"));

  router.get("/dashboards", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const dashboards = await withConnection((conn) => listDashboards(conn, req.auth!.userId));
    res.type("html").send(
      String(
        DashboardsListView({
          dashboards,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/dashboards", async (req: Request, res: Response) => {
    const { title = "", description = "" } = req.body as { title?: string; description?: string };
    const id = await withConnection((conn) =>
      createDashboard(conn, { userId: req.auth!.userId, title, description })
    );
    res.redirect(303, `/dashboards/${encodeURIComponent(id)}`);
  });

  router.get("/dashboards/:dashboardId", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const dashboardId = String(req.params.dashboardId);
    const isDataAdmin = isDataAdminPermissions(req.auth?.permissions);
    const { dashboard, reports } = await withConnection(async (conn) => {
      const roleIds = isDataAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
      const dash = await getDashboardWithCards(conn, dashboardId, req.auth!.userId, { roleIds, isAdmin: isDataAdmin });
      const all = await reportRepo.listReportsWithDetails(conn, { publishedOnly: true });
      const visible = await reportRepo.filterVisibleReportsForUser(conn, all, {
        userId: req.auth!.userId,
        roleIds,
        isAdmin: isDataAdmin,
      });
      return { dashboard: dash, reports: visible };
    });
    res.type("html").send(
      String(
        DashboardDetailView({
          dashboard,
          reports,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post("/dashboards/:dashboardId/cards", async (req: Request, res: Response) => {
    const dashboardId = String(req.params.dashboardId);
    const isDataAdmin = isDataAdminPermissions(req.auth?.permissions);
    const {
      reportId = "",
      title = "",
      vizType = "KPI",
      colSpan = "1",
    } = req.body as {
      reportId?: string;
      title?: string;
      vizType?: string;
      colSpan?: string;
    };

    const safeViz: ChartViewMode =
      vizType === "BAR" || vizType === "LINE" || vizType === "PIE" || vizType === "TABLE"
        ? vizType
        : "KPI";

    await withConnection(async (conn) => {
      const roleIds = isDataAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
      const all = await reportRepo.listReportsWithDetails(conn, { publishedOnly: true });
      const visible = await reportRepo.filterVisibleReportsForUser(conn, all, {
        userId: req.auth!.userId,
        roleIds,
        isAdmin: isDataAdmin,
      });
      const matched = visible.find((r) => r.reportId === reportId);
      if (!matched) {
        throw notFoundError("Published report not found");
      }

      if (safeViz !== "TABLE") {
        const settings = await reportRepo.getReportSettings(conn, reportId);
        if (!settings.allowedVisualizations.includes(safeViz)) {
          throw authzError("This visualization type is not enabled for this report.");
        }
      }

      await addCardToDashboard(conn, {
        dashboardId,
        userId: req.auth!.userId,
        reportId,
        title: title.trim() || matched.reportName || "Report Card",
        vizType: safeViz,
        colSpan: colSpan === "2" ? 2 : 1,
        roleIds,
        isAdmin: isDataAdmin,
      });
    });

    res.redirect(303, `/dashboards/${encodeURIComponent(dashboardId)}`);
  });

  router.delete("/dashboards/:dashboardId/cards/:cardId", async (req: Request, res: Response) => {
    await withConnection((conn) =>
      removeCardFromDashboard(conn, String(req.params.dashboardId), String(req.params.cardId), req.auth!.userId)
    );
    res.status(200).type("html").send("");
  });

  router.get("/dashboards/:dashboardId/cards/:cardId/render", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const dashboardId = String(req.params.dashboardId);
    const cardId = String(req.params.cardId);
    const isDataAdmin = isDataAdminPermissions(req.auth?.permissions);

    try {
      const { card, prepared } = await withConnection(async (conn) => {
        const roleIds = isDataAdmin ? [] : await getUserEffectiveRoleIds(conn, req.auth!.userId);
        const dash = await getDashboardWithCards(conn, dashboardId, req.auth!.userId, { roleIds, isAdmin: isDataAdmin });
        const found = dash.cards.find((c) => c.cardId === cardId);
        if (!found) throw notFoundError("Card not found");
        const prep = await prepareUserReportExecution(conn, {
          reportId: found.reportId,
          userId: req.auth!.userId,
          roleIds,
          isAdmin: isDataAdmin,
          page: 1,
          pageSize: 25,
        });
        return { card: found, prepared: prep };
      });

      if (card.vizType !== "TABLE" && !prepared.loaded.allowedVisualizations.includes(card.vizType)) {
        res
          .status(403)
          .type("html")
          .send(`<p class="text-xs text-[var(--err-600)]">This visualization type is not enabled for this report.</p>`);
        return;
      }

      // Execute dashboard card SQL strictly on the sandboxed read-only report pool
      let result: Awaited<ReturnType<typeof executePreparedUserReport>>;
      try {
        result = await withReportConnection((rConn) => executePreparedUserReport(rConn, prepared));
      } catch (err) {
        const e = err as Error & { __dzSqlHash?: string; __dzElapsedMs?: number };
        await withConnection((conn) =>
          recordUserReportExecutionOutcome(conn, prepared, {
            ok: false,
            elapsedMs: e.__dzElapsedMs ?? 0,
            sqlHash: e.__dzSqlHash,
            errorMessage: safeErrorMessage(err, true),
          })
        ).catch(() => {});
        throw err;
      }
      await withConnection((conn) =>
        recordUserReportExecutionOutcome(conn, prepared, {
          ok: true,
          rowCount: result.rows.length,
          elapsedMs: result.elapsedMs,
          hasMore: result.hasMore,
          sqlHash: result.compiled.sqlHash,
        })
      ).catch(() => {});

      if (card.vizType === "TABLE") {
        const headers = result.columns
          .map((c) => `<th class="px-2 py-1 border-b border-[var(--border)]">${esc(c.displayLabel)}</th>`)
          .join("");
        const rowsHtml = result.rows
          .slice(0, 10)
          .map(
            (r) =>
              `<tr class="border-b border-[var(--border)]">${result.columns
                .map((c) => `<td class="px-2 py-1">${esc(formatCellValue(r[c.columnKey], c.dataxDataType))}</td>`)
                .join("")}</tr>`
          )
          .join("");
        res
          .type("html")
          .send(
            `<div class="overflow-x-auto max-h-64"><table class="w-full text-xs text-left border-collapse"><thead class="bg-[var(--surface-sunken)]"><tr>${headers}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`
          );
        return;
      }

      res.type("html").send(
        renderSvgChartHtml({
          mode: card.vizType,
          columns: result.columns,
          rows: result.rows,
          xKey: card.xColumn ?? undefined,
          yKey: card.yColumn ?? undefined,
        })
      );
    } catch (err) {
      const status = err instanceof AppError ? err.statusCode : 500;
      res
        .status(status)
        .type("html")
        .send(`<p class="text-xs text-[var(--err-600)]">${esc(safeErrorMessage(err))}</p>`);
    }
  });

  return router;
}
