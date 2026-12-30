import crypto from "node:crypto";
import type oracledb from "oracledb";
import { withConnection } from "../db/pool.js";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { getEnv } from "../config/env.js";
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
  | "REPORT_PREVIEW_EXECUTED"
  | "REPORT_PUBLISHED"
  | "REPORT_ARCHIVED"
  | "REPORT_PERMISSION_UPDATED"
  | "DATA_SOURCE_BROWSED"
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
  /api[-_]?key|session|csrf|refresh|auth|password|passwd|secret|token|jwt|cookie|authorization|bind|bindparams|parameters|filtervalues|credential|cacert|privatekey/i;

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const QUERY_SECRET_RE = /([?&](?:token|id|secret|code|password|api_?key|_?csrf|session)=)[^&\s]+/gi;
const MAX_DETAIL_JSON_BYTES = 32_768;

const failedLoginWindow = new Map<string, { count: number; resetAt: number }>();

function truncateUtf8Bytes(value: string | null | undefined, maxBytes: number): string | null {
  if (!value) return null;
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
  const buf = Buffer.from(value, "utf8");
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8");
}

export function hashUnknownPrincipal(username: string): string {
  const secret = process.env.SESSION_SECRET || getEnv().SESSION_SECRET;
  const hash = crypto.createHmac("sha256", secret).update(`unknown-principal:${username.trim().toLowerCase()}`, "utf8").digest("hex");
  return `UNKNOWN_PRINCIPAL:${hash.slice(0, 12)}`;
}

export function shouldLogFailedLoginAudit(ip: string, principalKey: string): boolean {
  const now = Date.now();
  if (failedLoginWindow.size >= 10_000) {
    let scanned = 0;
    let deleted = false;
    for (const [k, v] of failedLoginWindow) {
      if (now >= v.resetAt) {
        failedLoginWindow.delete(k);
        deleted = true;
        break;
      }
      if (++scanned >= 256) break;
    }
    if (!deleted) {
      const oldestKey = failedLoginWindow.keys().next().value;
      if (oldestKey) failedLoginWindow.delete(oldestKey);
    }
  }
  const key = `${ip}|${principalKey}`;
  const entry = failedLoginWindow.get(key);
  if (!entry || now >= entry.resetAt) {
    failedLoginWindow.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 3;
}

export function redactAuditDetails(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "string") {
    const scrubbed = value
      .replace(JWT_RE, "[REDACTED_JWT]")
      .replace(BEARER_RE, "Bearer [REDACTED]")
      .replace(QUERY_SECRET_RE, "$1[REDACTED]");
    return scrubbed.length > 2000 ? `${scrubbed.slice(0, 2000)}...[TRUNCATED]` : scrubbed;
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
  input: AuditEventInput,
  options: { commit?: boolean } = {}
): Promise<string> {
  const { uuid, raw } = newUuidRaw();
  const redacted = input.detail ? redactAuditDetails(input.detail) : null;
  let detailStr = redacted ? JSON.stringify(redacted) : null;
  if (detailStr && Buffer.byteLength(detailStr, "utf8") > MAX_DETAIL_JSON_BYTES) {
    detailStr = JSON.stringify({ truncated: true, preview: detailStr.slice(0, 2000) });
  }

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
      truncateUtf8Bytes(input.actorUsername, 256),
      truncateUtf8Bytes(input.targetType, 64),
      truncateUtf8Bytes(input.targetId, 128),
      truncateUtf8Bytes(input.targetLabel, 256),
      detailStr,
      truncateUtf8Bytes(input.requestId, 64),
      input.executionId ? uuidToRaw(input.executionId) : null,
      truncateUtf8Bytes(input.ipAddress, 45),
      truncateUtf8Bytes(input.userAgent, 512),
    ]
  );
  if (options.commit !== false) {
    await conn.commit();
  }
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
    const escaped = filter.actor.toUpperCase().replace(/[\\%_]/g, "\\$&");
    binds.push(`%${escaped}%`);
    clauses.push(`UPPER(NVL(ACTOR_USERNAME, '')) LIKE :${binds.length} ESCAPE '\\'`);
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
