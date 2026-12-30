import { Router, type Request, type Response } from "express";
import { withConnection, withReportConnection } from "../../server/db/pool.js";
import { quoteIdentifier } from "../../server/domain/compiler/binds.js";
import { isRegistrableObject } from "../../server/domain/datasources/allowlist.js";
import { getEnv } from "../../server/config/env.js";
import { notFoundError, validationError } from "../../server/domain/errors/AppError.js";
import { authenticatePage, authorize, isDataAdminPermissions } from "../../server/middleware/authenticate.js";
import * as dataSourceRepo from "../../server/repositories/dataSourceRepo.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { BrowseDataView } from "../views/browse/BrowseDataView.js";

export function createBrowseRouter(): Router {
  const router = Router();
  router.use("/browse", authenticatePage, authorize("report.create"));

  router.get("/browse", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const canCreate = (req.auth?.permissions ?? []).includes("report.create");
    const sources = await withConnection((conn) => dataSourceRepo.listRegistered(conn));
    const active = sources.filter((s) => s.isActive);

    res.type("html").send(
      String(
        BrowseDataView({
          sources: active,
          canCreate,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  router.get("/browse/:sourceId", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const sourceId = String(req.params.sourceId);
    const perms = req.auth?.permissions ?? [];
    const canCreate = perms.includes("report.create");
    const canSample =
      perms.includes("datasource.manage") ||
      perms.includes("report.edit.any") ||
      isDataAdminPermissions(perms);
    const sampleRequested = req.query.sample === "1";

    const meta = await withConnection(async (conn) => {
      const sources = (await dataSourceRepo.listRegistered(conn)).filter((s) => s.isActive);
      const selected = await dataSourceRepo.findById(conn, sourceId);
      if (!selected || !selected.isActive) throw notFoundError("Data source not found");

      const columns = await dataSourceRepo.listColumns(conn, sourceId);
      return { sources, selected, columns };
    });

    let sampleColumns: string[] = [];
    let sampleRows: Record<string, unknown>[] = [];
    if (sampleRequested && canSample) {
      const env = getEnv();
      const regCheck = isRegistrableObject(meta.selected.oracleOwner, meta.selected.oracleName, env.ORACLE_USER);
      if (!regCheck.ok) {
        throw validationError(regCheck.reason);
      }
      const safeCols = meta.columns
        .filter((c) => c.dataxDataType !== "CLOB" && !/BLOB|RAW|BFILE|XMLTYPE/i.test(c.oracleDataType))
        .map((c) => quoteIdentifier(c.columnName));
      if (safeCols.length > 0) {
        await withReportConnection(
          async (rConn) => {
            rConn.callTimeout = 30_000;
            const sampleRes = await rConn.execute<Record<string, unknown>>(
              `SELECT ${safeCols.join(", ")} FROM ${quoteIdentifier(meta.selected.oracleOwner)}.${quoteIdentifier(meta.selected.oracleName)} WHERE ROWNUM <= 20`
            );
            sampleColumns = (sampleRes.metaData ?? []).map((m) => m.name);
            sampleRows = sampleRes.rows ?? [];
          },
          { readOnlyTransaction: true }
        );
        void recordAuditEvent({
          eventCategory: "REPORT",
          eventType: "DATA_SOURCE_BROWSED",
          actorUserId: req.auth!.userId,
          actorUsername: req.auth!.username,
          targetType: "DATA_SOURCE",
          targetId: meta.selected.sourceId,
          targetLabel: `${meta.selected.oracleOwner}.${meta.selected.oracleName}`,
          detail: { rowCount: sampleRows.length },
        });
      }
    }

    res.type("html").send(
      String(
        BrowseDataView({
          ...meta,
          sampleColumns,
          sampleRows,
          sampleRequested,
          canSample,
          canCreate,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  return router;
}
