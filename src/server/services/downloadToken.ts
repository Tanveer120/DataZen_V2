import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { getEnv } from "../config/env.js";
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

const consumedJtis = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  for (const [jti, exp] of consumedJtis) {
    if (now >= exp) consumedJtis.delete(jti);
  }
}, 5 * 60_000).unref();

export function generateDownloadToken(payload: ExportTokenPayload): string {
  const env = getEnv();
  return jwt.sign({ data: payload }, env.DOWNLOAD_TOKEN_SECRET, {
    expiresIn: env.DOWNLOAD_TOKEN_TTL_SEC,
    jwtid: randomUUID(),
    issuer: "datazen",
    audience: "datazen-export",
  });
}

export function consumeDownloadToken(token: string): ExportTokenPayload | null {
  try {
    const env = getEnv();
    const decoded = jwt.verify(token, env.DOWNLOAD_TOKEN_SECRET, {
      issuer: "datazen",
      audience: "datazen-export",
    }) as { data: ExportTokenPayload; jti?: string; exp?: number };

    if (decoded.jti) {
      if (consumedJtis.has(decoded.jti)) return null;
      const expMs = (decoded.exp ?? 0) * 1000 || Date.now() + env.DOWNLOAD_TOKEN_TTL_SEC * 1000;
      consumedJtis.set(decoded.jti, expMs);
    }
    return decoded.data ?? null;
  } catch {
    return null;
  }
}
