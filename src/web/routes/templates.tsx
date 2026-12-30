import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize, isDataAdminPermissions } from "../../server/middleware/authenticate.js";
import { sendHxNotification } from "../../server/middleware/flash.js";
import {
  deleteTemplate,
  listUserExecutions,
  listUserTemplates,
  saveTemplate,
  toggleFavorite,
} from "../../server/services/templateService.js";
import { checkAndRepairTemplate } from "../../server/services/compatibilityService.js";
import { TemplatesView, TemplateReconcileDialog } from "../views/templates/TemplatesView.js";
import { ExecutionHistoryView } from "../views/executions/ExecutionHistoryView.js";
import { FavoriteToggleButton } from "../views/runner/ReportRunnerView.js";
import { parseFormFilterTree } from "./runner.js";
import { esc } from "../views/html.js";

export function createTemplatesRouter(): Router {
  const router = Router();

  router.get("/templates", authenticatePage, authorize("report.run"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const isAdmin = isDataAdminPermissions(req.auth?.permissions);
    const templates = await withConnection((conn) =>
      listUserTemplates(conn, req.auth!.userId, { isAdmin })
    );
    res.type("html").send(
      String(
        TemplatesView({
          templates,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.post(
    "/reports/:reportId/templates",
    authenticatePage,
    authorize("report.run"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const body = req.body as Record<string, unknown>;
      const rawCols = body.selectedColumns;
      const selectedColumns = Array.isArray(rawCols)
        ? rawCols.map(String)
        : typeof rawCols === "string"
          ? [rawCols]
          : [];
      const filterTree = parseFormFilterTree(body);
      const parameters =
        body.parameters && typeof body.parameters === "object"
          ? (body.parameters as Record<string, unknown>)
          : {};

      const templateName = String(body.templateName ?? "");
      const description = typeof body.description === "string" ? body.description : undefined;

      const isAdmin = isDataAdminPermissions(req.auth?.permissions);
      await withConnection((conn) =>
        saveTemplate(conn, {
          reportId,
          userId: req.auth!.userId,
          templateName,
          description,
          selectedColumns,
          filterTree,
          sorts: [],
          parameters,
          actor: { isAdmin },
        })
      );

      sendHxNotification(res, {
        type: "success",
        title: "Template Saved",
        message: `"${templateName.trim()}" is ready in My Templates.`,
      });
      res.type("html").send(
        String(
          <span class="text-xs font-medium text-[var(--ok-600)]">
            Template &ldquo;{esc(templateName.trim())}&rdquo; saved.{" "}
            <a href="/templates" class="underline">
              View Templates
            </a>
          </span>
        )
      );
    }
  );

  router.get(
    "/templates/:templateId/reconcile",
    authenticatePage,
    authorize("report.run"),
    async (req: Request, res: Response) => {
      res.setHeader("Cache-Control", "private, no-store");
      const templateId = String(req.params.templateId);
      const isAdmin = isDataAdminPermissions(req.auth?.permissions);
      const checked = await withConnection((conn) =>
        checkAndRepairTemplate(conn, templateId, req.auth!.userId, { isAdmin })
      );
      res.type("html").send(
        String(
          TemplateReconcileDialog({
            templateId: checked.templateId,
            templateName: checked.templateName,
            reportId: checked.reportId,
            diagnostics: checked.compatibility.issues,
          })
        )
      );
    }
  );

  router.delete(
    "/templates/:templateId",
    authenticatePage,
    authorize("report.run"),
    async (req: Request, res: Response) => {
      const templateId = String(req.params.templateId);
      await withConnection((conn) => deleteTemplate(conn, templateId, req.auth!.userId));
      res.status(200).type("html").send("");
    }
  );

  router.post(
    "/reports/:reportId/favorite",
    authenticatePage,
    authorize("report.run"),
    async (req: Request, res: Response) => {
      const reportId = String(req.params.reportId);
      const isAdmin = isDataAdminPermissions(req.auth?.permissions);
      const isFavorited = await withConnection((conn) =>
        toggleFavorite(conn, reportId, req.auth!.userId, { isAdmin })
      );
      sendHxNotification(res, {
        type: isFavorited ? "success" : "info",
        title: isFavorited ? "Added to Favorites" : "Removed from Favorites",
      });
      res.type("html").send(String(FavoriteToggleButton({ reportId, isFavorited })));
    }
  );

  router.get("/executions", authenticatePage, authorize("report.run"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const executions = await withConnection((conn) => listUserExecutions(conn, req.auth!.userId));
    res.type("html").send(
      String(
        ExecutionHistoryView({
          executions,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  return router;
}
