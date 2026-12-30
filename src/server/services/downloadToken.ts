import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type oracledb from "oracledb";
import { getEnv } from "../config/env.js";
import { AppError } from "../domain/errors/AppError.js";
import type { FilterGroup } from "../domain/filters/filterTree.js";
import type { SortSpec } from "../domain/compiler/compiler.js";

export interface ExportTokenPayload {
  reportId: string;
  userId: string;
  username: string;
  isAdmin: boolean;
  selectedColumns?: string[];
  filterTree?: FilterGroup | null;
  sorts?: SortSpec[];
  parameters?: Record<string, unknown>;
  format?: "xlsx" | "csv" | "json";
}

export interface VerifiedDownloadToken {
  payload: ExportTokenPayload;
  jti: string;
  expiresAt: Date;
}

const MAX_PENDING_EXPORTS_PER_USER = 5;
const MAX_PENDING_EXPORTS_GLOBAL = 100;
const MAX_EXPORT_PAYLOAD_BYTES = 256 * 1024;

const ExportTokenPayloadSchema = z.object({
  reportId: z.string().uuid(),
  userId: z.string().uuid(),
  username: z.string().min(1).max(256),
  isAdmin: z.boolean(),
  selectedColumns: z.array(z.string().max(128)).max(100).optional(),
  filterTree: z.unknown().nullable().optional(),
  sorts: z
    .array(z.object({ columnKey: z.string().max(128), direction: z.enum(["ASC", "DESC"]) }))
    .max(20)
    .optional(),
  parameters: z.record(z.unknown()).optional(),
  format: z.enum(["xlsx", "csv", "json"]).optional(),
});

const consumedJtis = new Map<string, number>();
const pendingExportRequests = new Map<string, { payload: ExportTokenPayload; expiresAtMs: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [jti, exp] of consumedJtis) {
    if (now >= exp) consumedJtis.delete(jti);
  }
  for (const [id, rec] of pendingExportRequests) {
    if (now >= rec.expiresAtMs) pendingExportRequests.delete(id);
  }
}, 5 * 60_000).unref();

/**
 * Store export payload server-side and return only an opaque single-use request UUID
 * so filters, parameters, and user context never appear in URLs or browser history.
 */
export function createExportRequest(payload: ExportTokenPayload): string {
  const now = Date.now();
  let userCount = 0;
  for (const [id, rec] of pendingExportRequests) {
    if (now >= rec.expiresAtMs) {
      pendingExportRequests.delete(id);
    } else if (rec.payload.userId === payload.userId) {
      userCount++;
    }
  }
  if (userCount >= MAX_PENDING_EXPORTS_PER_USER) {
    throw new AppError("LIMIT", "EXPORT_REQUEST_LIMIT", "Too many pending export requests. Download or wait for existing links to expire.", 429);
  }
  if (pendingExportRequests.size >= MAX_PENDING_EXPORTS_GLOBAL) {
    throw new AppError("LIMIT", "EXPORT_REQUEST_LIMIT", "Export queue is temporarily full. Please retry shortly.", 429);
  }
  const serializedSize = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (serializedSize > MAX_EXPORT_PAYLOAD_BYTES) {
    throw new AppError("VALIDATION", "EXPORT_PAYLOAD_TOO_LARGE", "Export filter/parameter payload exceeds 256 KB limit.", 413);
  }
  const env = getEnv();
  const id = randomUUID();
  pendingExportRequests.set(id, {
    payload,
    expiresAtMs: now + env.DOWNLOAD_TOKEN_TTL_SEC * 1000,
  });
  return id;
}

export function peekExportRequest(id: string, userId: string): ExportTokenPayload | null {
  const rec = pendingExportRequests.get(id);
  if (!rec) return null;
  if (Date.now() >= rec.expiresAtMs) {
    pendingExportRequests.delete(id);
    return null;
  }
  // Verify ownership BEFORE deleting so another user cannot burn a victim's download link
  if (rec.payload.userId !== userId) {
    return null;
  }
  return rec.payload;
}

export function consumeExportRequest(id: string, userId: string): ExportTokenPayload | null {
  const payload = peekExportRequest(id, userId);
  if (!payload) return null;
  pendingExportRequests.delete(id);
  return payload;
}

export function generateDownloadToken(payload: ExportTokenPayload): string {
  const env = getEnv();
  return jwt.sign({ data: payload }, env.DOWNLOAD_TOKEN_SECRET, {
    algorithm: "HS256",
    expiresIn: env.DOWNLOAD_TOKEN_TTL_SEC,
    jwtid: randomUUID(),
    issuer: "datazen",
    audience: "datazen-export",
  });
}

export function verifyDownloadToken(token: string): VerifiedDownloadToken | null {
  try {
    const env = getEnv();
    const decoded = jwt.verify(token, env.DOWNLOAD_TOKEN_SECRET, {
      algorithms: ["HS256"],
      issuer: "datazen",
      audience: "datazen-export",
    }) as { data?: unknown; jti?: string; exp?: number };

    if (!decoded.data || typeof decoded.jti !== "string" || decoded.jti.length === 0 || typeof decoded.exp !== "number") {
      return null;
    }
    const parsed = ExportTokenPayloadSchema.safeParse(decoded.data);
    if (!parsed.success) return null;

    return {
      payload: parsed.data as ExportTokenPayload,
      jti: decoded.jti,
      expiresAt: new Date(decoded.exp * 1000),
    };
  } catch {
    return null;
  }
}

export async function consumeDownloadTokenPersistent(
  conn: oracledb.Connection,
  jti: string,
  expiresAt: Date
): Promise<boolean> {
  if (consumedJtis.has(jti)) return false;
  try {
    await conn.execute(
      `INSERT INTO DZ_CONSUMED_DOWNLOAD_TOKENS (JTI, EXPIRES_AT) VALUES (:1, :2)`,
      [jti, expiresAt]
    );
    await conn.commit();
    consumedJtis.set(jti, expiresAt.getTime());
    return true;
  } catch (err) {
    const errorNum = (err as { errorNum?: number }).errorNum;
    if (errorNum === 1) {
      consumedJtis.set(jti, expiresAt.getTime());
      return false;
    }
    throw err;
  }
}

/**
 * Synchronous single-use verifier for in-process callers and unit tests.
 * HTTP download routes should prefer verifyDownloadToken + consumeDownloadTokenPersistent after ownership and semaphore checks.
 */
export function consumeDownloadToken(token: string): ExportTokenPayload | null {
  const verified = verifyDownloadToken(token);
  if (!verified) return null;
  if (consumedJtis.has(verified.jti)) return null;
  consumedJtis.set(verified.jti, verified.expiresAt.getTime());
  return verified.payload;
}
