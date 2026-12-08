import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { authenticatePage, authorize, isAdminPermissions } from "../../server/middleware/authenticate.js";
import { getUserReportDefinition, executeUserReport } from "../../server/services/runnerService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import {
  buildAuditArtifactNames,
  writeExecutionInputFile,
  writeExecutionOutputFile,
} from "../../server/services/executionAuditFiles.js";
import { checkAndRepairTemplate } from "../../server/services/compatibilityService.js";
import { isReportFavorited } from "../../server/services/templateService.js";
import type { ChartViewMode } from "../../server/domain/charts/svgChart.js";
import type { FilterGroup, FilterCondition } from "../../server/domain/filters/filterTree.js";
import type { OperatorCode } from "../../server/domain/operators/catalogue.js";
import {
  ReportRunnerView,
  FilterBuilderPartial,
  FilterRowPartial,
  ResultGridPartial,
} from "../views/runner/ReportRunnerView.js";

export function parseFormFilterTree(body: Record<string, unknown>): FilterGroup {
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

  return { type: "group", logic, children };
}

export function createRunnerRouter(): Router {
  const router = Router();
  router.use("/reports", authenticatePage, authorize("report.run"));

  router.get("/reports/:reportId/run", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const reportId = String(req.params.reportId);
    const templateId = typeof req.query.templateId === "string" ? req.query.templateId : "";
    const isAdmin = isAdminPermissions(req.auth?.permissions);

    const { definition, isFavorited, checkedTemplate } = await withConnection(async (conn) => {
      const def = await getUserReportDefinition(conn, reportId, req.auth!.userId, [], isAdmin);
      const fav = await isReportFavorited(conn, reportId, req.auth!.userId);
      const checked = templateId
        ? await checkAndRepairTemplate(conn, templateId, req.auth!.userId)
        : null;
      return { definition: def, isFavorited: fav, checkedTemplate: checked };
    });

    res.type("html").send(
      String(
        ReportRunnerView({
          definition,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
          isFavorited,
          initialState: checkedTemplate
            ? {
                templateName: checkedTemplate.templateName,
                selectedColumns: checkedTemplate.compatibility.repaired.selectedColumns,
                filterTree: checkedTemplate.compatibility.repaired.filterTree,
                parameters: checkedTemplate.compatibility.repaired.parameters,
              }
            : undefined,
          compatibilityNotice: checkedTemplate
            ? {
                status: checkedTemplate.compatibility.status,
                issues: checkedTemplate.compatibility.issues,
              }
            : undefined,
        })
      )
    );
  });

  router.post("/reports/:reportId/partials/filter-tree", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const action = typeof req.query.action === "string" ? req.query.action : "";
    const removeIdx = typeof req.query.index === "string" ? parseInt(req.query.index, 10) : -1;
    const isAdmin = isAdminPermissions(req.auth?.permissions);

    const def = await withConnection((conn) =>
      getUserReportDefinition(conn, reportId, req.auth!.userId, [], isAdmin)
    );
    const tree = parseFormFilterTree(req.body as Record<string, unknown>);

    if (action === "add" && def.filterFields.length > 0) {
      const firstField = def.filterFields[0]!;
      tree.children.push({
        type: "condition",
        fieldKey: firstField.fieldKey,
        operator: firstField.operators[0] ?? "EQ",
        value: "",
      });
    } else if (action === "remove" && removeIdx >= 0 && removeIdx < tree.children.length) {
      tree.children.splice(removeIdx, 1);
    }

    res.type("html").send(String(FilterBuilderPartial({ reportId, filterFields: def.filterFields, tree })));
  });

  router.get("/reports/:reportId/partials/filter-row", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const index = parseInt(String(req.query.index ?? "0"), 10) || 0;
    const rawFilters = (req.query.filters as Record<string, Record<string, string>> | undefined)?.[String(index)];
    const fieldKey = String(req.query.fieldKey ?? rawFilters?.fieldKey ?? "");
    const requestedOp = (req.query.operator ?? rawFilters?.operator) as OperatorCode | undefined;
    const value = rawFilters?.value ?? "";
    const value2 = rawFilters?.value2 ?? "";
    const isAdmin = isAdminPermissions(req.auth?.permissions);

    const def = await withConnection((conn) =>
      getUserReportDefinition(conn, reportId, req.auth!.userId, [], isAdmin)
    );
    const matched = def.filterFields.find((f) => f.fieldKey === fieldKey) ?? def.filterFields[0];
    const allowedOps = matched?.operators ?? [];
    const operator = requestedOp && allowedOps.includes(requestedOp) ? requestedOp : (allowedOps[0] ?? "EQ");
    res.type("html").send(
      String(
        FilterRowPartial({
          reportId,
          index,
          fieldKey: matched?.fieldKey ?? fieldKey,
          operator,
          value,
          value2,
          filterFields: def.filterFields,
        })
      )
    );
  });

  router.post("/reports/:reportId/execute", async (req: Request, res: Response) => {
    const reportId = String(req.params.reportId);
    const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
    const isAdmin = isAdminPermissions(req.auth?.permissions);
    const body = req.body as Record<string, unknown>;

    const rawCols = body.selectedColumns;
    const selectedColumns = Array.isArray(rawCols)
      ? rawCols.map(String)
      : typeof rawCols === "string"
        ? [rawCols]
        : undefined;

    const filterTree = parseFormFilterTree(body);
    const parameters =
      body.parameters && typeof body.parameters === "object"
        ? (body.parameters as Record<string, unknown>)
        : {};
    const rawView = String(req.query.viewMode ?? body.viewMode ?? "TABLE").toUpperCase();
    const viewMode: ChartViewMode =
      rawView === "BAR" || rawView === "LINE" || rawView === "PIE" || rawView === "KPI"
        ? rawView
        : "TABLE";
    const chartX = typeof body.chartX === "string" ? body.chartX : undefined;
    const chartY = typeof body.chartY === "string" ? body.chartY : undefined;

    try {
      const result = await withConnection((conn) =>
        executeUserReport(conn, {
          reportId,
          userId: req.auth!.userId,
          roleIds: [],
          isAdmin,
          selectedColumns,
          filterTree,
          parameters,
          page,
          pageSize: 50,
        })
      );
      if (viewMode !== "TABLE" && !result.allowedVisualizations.includes(viewMode)) {
        res.status(403).type("html").send(
          String(
            ResultGridPartial({
              reportId,
              error: "This visualization type is not enabled for this report.",
            })
          )
        );
        return;
      }
      res.type("html").send(
        String(ResultGridPartial({ reportId, viewMode, chartX, chartY, ...result }))
      );
      const artifactNames = buildAuditArtifactNames(result.reportCode, req.auth?.username ?? "user");
      void Promise.all([
        writeExecutionInputFile({
          filename: artifactNames.inputFile,
          reportCode: result.reportCode,
          reportName: result.reportName,
          username: req.auth?.username ?? "user",
          executedAt: artifactNames.timestamp,
          selectedColumns,
          parameters,
          filterTree,
        }),
        writeExecutionOutputFile({
          filename: artifactNames.outputFile,
          columns: result.columns,
          rows: result.rows,
        }),
      ])
        .then(() =>
          recordAuditEvent({
            eventCategory: "EXECUTION",
            eventType: "REPORT_EXECUTED",
            actorUserId: req.auth?.userId,
            actorUsername: req.auth?.username,
            targetType: "REPORT",
            targetId: reportId,
            targetLabel: result.reportCode,
            detail: {
              page,
              rowCount: result.rows.length,
              elapsedMs: result.elapsedMs,
              inputFile: artifactNames.inputFile,
              outputFile: artifactNames.outputFile,
            },
            requestId: req.id ? String(req.id) : null,
            ipAddress: req.ip ?? null,
          })
        )
        .catch(() => {});
    } catch (err) {
      void recordAuditEvent({
        eventCategory: "EXECUTION",
        eventType: "REPORT_EXECUTION_FAILED",
        outcome: "ERROR",
        actorUserId: req.auth?.userId,
        actorUsername: req.auth?.username,
        targetType: "REPORT",
        targetId: reportId,
        detail: { error: (err as Error).message },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
      });
      res.status(200).type("html").send(String(ResultGridPartial({ reportId, error: (err as Error).message })));
    }
  });

  return router;
}
