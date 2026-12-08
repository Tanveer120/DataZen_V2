import type oracledb from "oracledb";
import { withConnection } from "../db/pool.js";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { getLogger } from "../config/logger.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";

export type AuditCategory =
  | "AUTH"
  | "ADMIN"
  | "REPORT"
  | "EXECUTION"
  | "EXPORT"
  | "TEMPLATE"
  | "SYSTEM";

export type AuditEventType =
  | "AUTH_LOGIN_SUCCESS"
  | "AUTH_LOGIN_FAILURE"
  | "AUTH_LOGOUT"
  | "AUTH_SESSION_REVOKED"
  | "ADMIN_USER_STATUS_CHANGED"
  | "ADMIN_ROLE_UPDATED"
  | "ADMIN_AD_GROUP_MAPPED"
  | "ADMIN_DATASOURCE_REGISTERED"
  | "ADMIN_SETTING_UPDATED"
  | "REPORT_CREATED"
  | "REPORT_VERSION_SAVED"
  | "REPORT_PUBLISHED"
  | "REPORT_ARCHIVED"
  | "REPORT_PERMISSION_UPDATED"
  | "REPORT_EXECUTED"
  | "REPORT_EXECUTION_FAILED"
  | "REPORT_EXECUTION_CANCELLED"
  | "REPORT_EXPORTED"
  | "REPORT_EXPORT_FAILED"
  | "TEMPLATE_SAVED"
  | "TEMPLATE_REPAIRED"
  | "TEMPLATE_DELETED"
  | "RETENTION_CLEANUP_RUN";

export type AuditOutcome = "SUCCESS" | "FAILURE" | "ERROR";

export interface AuditEventInput {
  eventCategory: AuditCategory;
  eventType: AuditEventType;
  outcome?: AuditOutcome;
  actorUserId?: string | null;
  actorUsername?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  detail?: Record<string, unknown> | null;
  requestId?: string | null;
  executionId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const SENSITIVE_KEY_RE =
  /password|passwd|secret|token|jwt|cookie|authorization|bind|bindparams|parameters|filtervalues|credential|cacert|privatekey/i;

export function redactAuditDetails(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > 2000 ? `${value.slice(0, 2000)}...[TRUNCATED]` : value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactAuditDetails(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactAuditDetails(v, depth + 1);
    }
  }
  return out;
}

export async function insertAuditEvent(
  conn: oracledb.Connection,
  input: AuditEventInput
): Promise<string> {
  const { uuid, raw } = newUuidRaw();
  const redacted = input.detail ? redactAuditDetails(input.detail) : null;

  await conn.execute(
    `INSERT INTO DZ_AUDIT_EVENTS (
       EVENT_ID, EVENT_CATEGORY, EVENT_TYPE, OUTCOME,
       ACTOR_USER_ID, ACTOR_USERNAME, TARGET_TYPE, TARGET_ID, TARGET_LABEL,
       DETAIL_JSON, REQUEST_ID, EXECUTION_ID, IP_ADDRESS, USER_AGENT
     ) VALUES (
       :1, :2, :3, :4,
       :5, :6, :7, :8, :9,
       :10, :11, :12, :13, :14
     )`,
    [
      raw,
      input.eventCategory,
      input.eventType,
      input.outcome ?? "SUCCESS",
      input.actorUserId ? uuidToRaw(input.actorUserId) : null,
      input.actorUsername ?? null,
      input.targetType ?? null,
      input.targetId ?? null,
      input.targetLabel ?? null,
      redacted ? JSON.stringify(redacted) : null,
      input.requestId ?? null,
      input.executionId ? uuidToRaw(input.executionId) : null,
      input.ipAddress ?? null,
      input.userAgent ? input.userAgent.slice(0, 500) : null,
    ]
  );
  await conn.commit();
  return uuid;
}

/**
 * Out-of-transaction audit write using an independent pool connection.
 * Never throws so primary business operations are never masked by audit failures.
 */
export async function recordAuditEvent(input: AuditEventInput): Promise<void> {
  try {
    await withConnection((conn) => insertAuditEvent(conn, input));
  } catch (err) {
    getLogger().warn({ err, eventType: input.eventType }, "Out-of-transaction audit write failed");
  }
}

export interface AuditEventRow {
  eventId: string;
  occurredAt: string;
  eventCategory: AuditCategory;
  eventType: string;
  outcome: AuditOutcome;
  actorUserId: string | null;
  actorUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  detailJson: string | null;
  requestId: string | null;
  ipAddress: string | null;
}

export interface AuditFilter {
  category?: string;
  eventType?: string;
  outcome?: string;
  actor?: string;
  limit?: number;
}

export async function listAuditEvents(
  conn: oracledb.Connection,
  filter: AuditFilter = {}
): Promise<AuditEventRow[]> {
  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (filter.category) {
    binds.push(filter.category);
    clauses.push(`EVENT_CATEGORY = :${binds.length}`);
  }
  if (filter.eventType) {
    binds.push(filter.eventType);
    clauses.push(`EVENT_TYPE = :${binds.length}`);
  }
  if (filter.outcome) {
    binds.push(filter.outcome);
    clauses.push(`OUTCOME = :${binds.length}`);
  }
  if (filter.actor) {
    binds.push(`%${filter.actor.toUpperCase()}%`);
    clauses.push(`UPPER(NVL(ACTOR_USERNAME, '')) LIKE :${binds.length}`);
  }

  const limit = Math.min(200, Math.max(1, filter.limit ?? 100));
  binds.push(limit);

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await conn.execute<{
    EVENT_ID: Buffer;
    OCCURRED_AT: Date;
    EVENT_CATEGORY: AuditCategory;
    EVENT_TYPE: string;
    OUTCOME: AuditOutcome;
    ACTOR_USER_ID: Buffer | null;
    ACTOR_USERNAME: string | null;
    TARGET_TYPE: string | null;
    TARGET_ID: string | null;
    TARGET_LABEL: string | null;
    DETAIL_JSON: string | null;
    REQUEST_ID: string | null;
    IP_ADDRESS: string | null;
  }>(
    `SELECT EVENT_ID, OCCURRED_AT, EVENT_CATEGORY, EVENT_TYPE, OUTCOME,
            ACTOR_USER_ID, ACTOR_USERNAME, TARGET_TYPE, TARGET_ID, TARGET_LABEL,
            DETAIL_JSON, REQUEST_ID, IP_ADDRESS
     FROM DZ_AUDIT_EVENTS
     ${where}
     ORDER BY OCCURRED_AT DESC
     FETCH FIRST :${binds.length} ROWS ONLY`,
    binds as oracledb.BindParameters
  );

  return (res.rows ?? []).map((r) => ({
    eventId: rawToUuid(r.EVENT_ID),
    occurredAt: formatDateTime(r.OCCURRED_AT),
    eventCategory: r.EVENT_CATEGORY,
    eventType: r.EVENT_TYPE,
    outcome: r.OUTCOME,
    actorUserId: r.ACTOR_USER_ID ? rawToUuid(r.ACTOR_USER_ID) : null,
    actorUsername: r.ACTOR_USERNAME,
    targetType: r.TARGET_TYPE,
    targetId: r.TARGET_ID,
    targetLabel: r.TARGET_LABEL,
    detailJson: r.DETAIL_JSON,
    requestId: r.REQUEST_ID,
    ipAddress: r.IP_ADDRESS,
  }));
}

export async function getAuditEventById(
  conn: oracledb.Connection,
  eventId: string
): Promise<AuditEventRow | null> {
  const res = await conn.execute<{
    EVENT_ID: Buffer;
    OCCURRED_AT: Date;
    EVENT_CATEGORY: AuditCategory;
    EVENT_TYPE: string;
    OUTCOME: AuditOutcome;
    ACTOR_USER_ID: Buffer | null;
    ACTOR_USERNAME: string | null;
    TARGET_TYPE: string | null;
    TARGET_ID: string | null;
    TARGET_LABEL: string | null;
    DETAIL_JSON: string | null;
    REQUEST_ID: string | null;
    IP_ADDRESS: string | null;
  }>(
    `SELECT EVENT_ID, OCCURRED_AT, EVENT_CATEGORY, EVENT_TYPE, OUTCOME,
            ACTOR_USER_ID, ACTOR_USERNAME, TARGET_TYPE, TARGET_ID, TARGET_LABEL,
            DETAIL_JSON, REQUEST_ID, IP_ADDRESS
     FROM DZ_AUDIT_EVENTS
     WHERE EVENT_ID = :1`,
    [uuidToRaw(eventId)]
  );

  const r = res.rows?.[0];
  if (!r) return null;
  return {
    eventId: rawToUuid(r.EVENT_ID),
    occurredAt: formatDateTime(r.OCCURRED_AT),
    eventCategory: r.EVENT_CATEGORY,
    eventType: r.EVENT_TYPE,
    outcome: r.OUTCOME,
    actorUserId: r.ACTOR_USER_ID ? rawToUuid(r.ACTOR_USER_ID) : null,
    actorUsername: r.ACTOR_USERNAME,
    targetType: r.TARGET_TYPE,
    targetId: r.TARGET_ID,
    targetLabel: r.TARGET_LABEL,
    detailJson: r.DETAIL_JSON,
    requestId: r.REQUEST_ID,
    ipAddress: r.IP_ADDRESS,
  };
}
