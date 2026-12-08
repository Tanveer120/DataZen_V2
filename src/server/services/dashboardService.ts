import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import type { ChartViewMode } from "../domain/charts/svgChart.js";

export interface DashboardSummary {
  dashboardId: string;
  title: string;
  description: string | null;
  isShared: boolean;
  cardCount: number;
  updatedAt: string;
}

export interface DashboardCardRow {
  cardId: string;
  dashboardId: string;
  reportId: string;
  reportName: string;
  title: string;
  vizType: ChartViewMode;
  xColumn: string | null;
  yColumn: string | null;
  colSpan: number;
  displayOrder: number;
}

export interface DashboardDetail {
  dashboardId: string;
  title: string;
  description: string | null;
  ownerUserId: string;
  isShared: boolean;
  cards: DashboardCardRow[];
}

export async function listDashboards(
  conn: oracledb.Connection,
  userId: string
): Promise<DashboardSummary[]> {
  const res = await conn.execute<{
    DASHBOARD_ID: Buffer;
    TITLE: string;
    DESCRIPTION: string | null;
    IS_SHARED: string;
    CARD_COUNT: number;
    UPDATED_AT: Date;
  }>(
    `SELECT d.DASHBOARD_ID, d.TITLE, d.DESCRIPTION, d.IS_SHARED, d.UPDATED_AT,
            (SELECT COUNT(*) FROM DZ_DASHBOARD_CARDS c WHERE c.DASHBOARD_ID = d.DASHBOARD_ID) AS CARD_COUNT
     FROM DZ_DASHBOARDS d
     WHERE d.IS_SHARED = 'Y' OR d.OWNER_USER_ID = :1
     ORDER BY d.UPDATED_AT DESC`,
    [uuidToRaw(userId)]
  );

  return (res.rows ?? []).map((r) => ({
    dashboardId: rawToUuid(r.DASHBOARD_ID),
    title: r.TITLE,
    description: r.DESCRIPTION,
    isShared: r.IS_SHARED === "Y",
    cardCount: Number(r.CARD_COUNT ?? 0),
    updatedAt: formatDateTime(r.UPDATED_AT),
  }));
}

export async function createDashboard(
  conn: oracledb.Connection,
  input: { userId: string; title: string; description?: string; isShared?: boolean }
): Promise<string> {
  const title = input.title.trim();
  if (!title) throw validationError("Dashboard title is required");

  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_DASHBOARDS (DASHBOARD_ID, TITLE, DESCRIPTION, OWNER_USER_ID, IS_SHARED)
     VALUES (:1, :2, :3, :4, :5)`,
    [raw, title, input.description?.trim() || null, uuidToRaw(input.userId), input.isShared === false ? "N" : "Y"]
  );
  await conn.commit();
  return uuid;
}

export async function getDashboardWithCards(
  conn: oracledb.Connection,
  dashboardId: string,
  userId: string
): Promise<DashboardDetail> {
  const dRaw = uuidToRaw(dashboardId);
  const dRes = await conn.execute<{
    DASHBOARD_ID: Buffer;
    TITLE: string;
    DESCRIPTION: string | null;
    OWNER_USER_ID: Buffer;
    IS_SHARED: string;
  }>(
    `SELECT DASHBOARD_ID, TITLE, DESCRIPTION, OWNER_USER_ID, IS_SHARED
     FROM DZ_DASHBOARDS
     WHERE DASHBOARD_ID = :1 AND (IS_SHARED = 'Y' OR OWNER_USER_ID = :2)`,
    [dRaw, uuidToRaw(userId)]
  );
  const d = dRes.rows?.[0];
  if (!d) throw notFoundError("Dashboard not found");

  const cRes = await conn.execute<{
    CARD_ID: Buffer;
    DASHBOARD_ID: Buffer;
    REPORT_ID: Buffer;
    REPORT_NAME: string;
    TITLE: string;
    VIZ_TYPE: ChartViewMode;
    X_COLUMN: string | null;
    Y_COLUMN: string | null;
    COL_SPAN: number;
    DISPLAY_ORDER: number;
  }>(
    `SELECT c.CARD_ID, c.DASHBOARD_ID, c.REPORT_ID, r.REPORT_NAME, c.TITLE,
            c.VIZ_TYPE, c.X_COLUMN, c.Y_COLUMN, c.COL_SPAN, c.DISPLAY_ORDER
     FROM DZ_DASHBOARD_CARDS c
     JOIN DZ_REPORTS r ON r.REPORT_ID = c.REPORT_ID
     WHERE c.DASHBOARD_ID = :1
     ORDER BY c.DISPLAY_ORDER, c.CREATED_AT`,
    [dRaw]
  );

  return {
    dashboardId,
    title: d.TITLE,
    description: d.DESCRIPTION,
    ownerUserId: rawToUuid(d.OWNER_USER_ID),
    isShared: d.IS_SHARED === "Y",
    cards: (cRes.rows ?? []).map((c) => ({
      cardId: rawToUuid(c.CARD_ID),
      dashboardId,
      reportId: rawToUuid(c.REPORT_ID),
      reportName: c.REPORT_NAME,
      title: c.TITLE,
      vizType: c.VIZ_TYPE,
      xColumn: c.X_COLUMN,
      yColumn: c.Y_COLUMN,
      colSpan: Number(c.COL_SPAN || 1),
      displayOrder: Number(c.DISPLAY_ORDER || 1),
    })),
  };
}

export async function addCardToDashboard(
  conn: oracledb.Connection,
  input: {
    dashboardId: string;
    userId: string;
    reportId: string;
    title: string;
    vizType: ChartViewMode;
    xColumn?: string;
    yColumn?: string;
    colSpan?: number;
  }
): Promise<string> {
  const { uuid, raw } = newUuidRaw();
  const dRaw = uuidToRaw(input.dashboardId);
  const rRaw = uuidToRaw(input.reportId);
  const uRaw = uuidToRaw(input.userId);

  const ownerCheck = await conn.execute<{ DASHBOARD_ID: Buffer }>(
    `SELECT DASHBOARD_ID FROM DZ_DASHBOARDS WHERE DASHBOARD_ID = :1 AND OWNER_USER_ID = :2`,
    [dRaw, uRaw]
  );
  if (!ownerCheck.rows?.[0]) {
    throw notFoundError("Dashboard not found");
  }

  const ordRes = await conn.execute<{ NEXT_ORD: number }>(
    `SELECT NVL(MAX(DISPLAY_ORDER), 0) + 1 AS NEXT_ORD FROM DZ_DASHBOARD_CARDS WHERE DASHBOARD_ID = :1`,
    [dRaw]
  );
  const nextOrd = Number(ordRes.rows?.[0]?.NEXT_ORD ?? 1);

  await conn.execute(
    `INSERT INTO DZ_DASHBOARD_CARDS
     (CARD_ID, DASHBOARD_ID, REPORT_ID, TITLE, VIZ_TYPE, X_COLUMN, Y_COLUMN, COL_SPAN, DISPLAY_ORDER)
     VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9)`,
    [
      raw,
      dRaw,
      rRaw,
      input.title.trim() || "Report Card",
      input.vizType,
      input.xColumn?.trim() || null,
      input.yColumn?.trim() || null,
      input.colSpan === 2 ? 2 : 1,
      nextOrd,
    ]
  );
  await conn.execute(`UPDATE DZ_DASHBOARDS SET UPDATED_AT = SYSTIMESTAMP WHERE DASHBOARD_ID = :1`, [dRaw]);
  await conn.commit();
  return uuid;
}

export async function removeCardFromDashboard(
  conn: oracledb.Connection,
  dashboardId: string,
  cardId: string,
  userId: string
): Promise<void> {
  const dRaw = uuidToRaw(dashboardId);
  const uRaw = uuidToRaw(userId);
  const res = await conn.execute(
    `DELETE FROM DZ_DASHBOARD_CARDS
     WHERE DASHBOARD_ID = :1
       AND CARD_ID = :2
       AND EXISTS (
         SELECT 1 FROM DZ_DASHBOARDS d
         WHERE d.DASHBOARD_ID = :3 AND d.OWNER_USER_ID = :4
       )`,
    [dRaw, uuidToRaw(cardId), dRaw, uRaw]
  );
  if ((res.rowsAffected ?? 0) === 0) {
    throw notFoundError("Dashboard card not found");
  }
  await conn.commit();
}
