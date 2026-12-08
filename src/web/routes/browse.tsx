import { Router, type Request, type Response } from "express";
import { withConnection } from "../../server/db/pool.js";
import { quoteIdentifier } from "../../server/domain/compiler/binds.js";
import { notFoundError } from "../../server/domain/errors/AppError.js";
import { authenticatePage, authorize } from "../../server/middleware/authenticate.js";
import * as dataSourceRepo from "../../server/repositories/dataSourceRepo.js";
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
    const canCreate = (req.auth?.permissions ?? []).includes("report.create");

    const data = await withConnection(async (conn) => {
      const sources = (await dataSourceRepo.listRegistered(conn)).filter((s) => s.isActive);
      const selected = await dataSourceRepo.findById(conn, sourceId);
      if (!selected || !selected.isActive) throw notFoundError("Data source not found");

      const columns = await dataSourceRepo.listColumns(conn, sourceId);
      const sampleRes = await conn.execute<Record<string, unknown>>(
        `SELECT * FROM ${quoteIdentifier(selected.oracleOwner)}.${quoteIdentifier(selected.oracleName)} WHERE ROWNUM <= 20`
      );
      const sampleColumns = (sampleRes.metaData ?? []).map((m) => m.name);
      return {
        sources,
        selected,
        columns,
        sampleColumns,
        sampleRows: sampleRes.rows ?? [],
      };
    });

    res.type("html").send(
      String(
        BrowseDataView({
          ...data,
          canCreate,
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
        })
      )
    );
  });

  return router;
}
