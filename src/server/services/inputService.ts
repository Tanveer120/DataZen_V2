import crypto from "node:crypto";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";
import { AppError, notFoundError, validationError } from "../domain/errors/AppError.js";

export interface PendingInputSet {
  setRef: string;
  userId: string;
  dataType: DataxDataType;
  values: Array<string | number>;
  duplicateCount: number;
  invalidCount: number;
  expiresAt: number;
}

const MAX_VALUES = 50_000;
const MAX_TOKENS_SCAN = 200_000;
const MAX_SETS_PER_USER = 5;
const MAX_GLOBAL_SETS = 50;
const TTL_MS = 30 * 60_000;
const pendingSets = new Map<string, PendingInputSet>();

function pruneExpiredSets(now = Date.now()): void {
  for (const [k, v] of pendingSets) {
    if (now >= v.expiresAt) pendingSets.delete(k);
  }
}

setInterval(() => {
  pruneExpiredSets();
}, 5 * 60_000).unref();

export function parseLargeInputText(
  rawText: string,
  dataType: DataxDataType
): { values: Array<string | number>; duplicateCount: number; invalidCount: number } {
  if (typeof rawText !== "string") {
    throw validationError("Input text must be a string.");
  }

  const seen = new Set<string | number>();
  const values: Array<string | number> = [];
  let duplicateCount = 0;
  let invalidCount = 0;
  let scannedTokens = 0;

  const tokenRe = /[^\r\n,;\t]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(rawText)) !== null) {
    const tok = match[0].trim();
    if (!tok) continue;

    scannedTokens++;
    if (scannedTokens > MAX_TOKENS_SCAN) {
      throw new AppError(
        "LIMIT",
        "VALIDATION_LIST_TOO_LARGE",
        `Large input exceeds the maximum of ${MAX_TOKENS_SCAN} tokens.`,
        413
      );
    }

    if (dataType === "NUMBER") {
      const n = Number(tok);
      if (!Number.isFinite(n)) {
        invalidCount++;
        continue;
      }
      if (seen.has(n)) {
        duplicateCount++;
        continue;
      }
      seen.add(n);
      values.push(n);
    } else if (dataType === "DATE") {
      const parsed = Date.parse(tok);
      if (!Number.isFinite(parsed)) {
        invalidCount++;
        continue;
      }
      if (seen.has(tok)) {
        duplicateCount++;
        continue;
      }
      seen.add(tok);
      values.push(tok);
    } else {
      if (Buffer.byteLength(tok, "utf8") > 4000) {
        invalidCount++;
        continue;
      }
      if (seen.has(tok)) {
        duplicateCount++;
        continue;
      }
      seen.add(tok);
      values.push(tok);
    }

    if (values.length > MAX_VALUES) {
      throw new AppError(
        "LIMIT",
        "VALIDATION_LIST_TOO_LARGE",
        `Large input exceeds the maximum of ${MAX_VALUES} unique values.`,
        413
      );
    }
  }

  if (scannedTokens === 0) {
    throw validationError("Input set is empty.");
  }

  return { values, duplicateCount, invalidCount };
}

export function storePendingInput(
  userId: string,
  rawText: string,
  dataType: DataxDataType
): PendingInputSet {
  pruneExpiredSets();

  let userCount = 0;
  for (const rec of pendingSets.values()) {
    if (rec.userId === userId) userCount++;
  }
  if (userCount >= MAX_SETS_PER_USER) {
    throw new AppError(
      "LIMIT",
      "INPUT_SET_LIMIT",
      `You already have ${MAX_SETS_PER_USER} active input sets. Clear an existing set before uploading another.`,
      429
    );
  }
  if (pendingSets.size >= MAX_GLOBAL_SETS) {
    throw new AppError(
      "LIMIT",
      "INPUT_SET_LIMIT",
      "Server input-set cache is full. Please retry shortly.",
      429
    );
  }

  const parsed = parseLargeInputText(rawText, dataType);
  const setRef = crypto.randomUUID();
  const record: PendingInputSet = {
    setRef,
    userId,
    dataType,
    values: parsed.values,
    duplicateCount: parsed.duplicateCount,
    invalidCount: parsed.invalidCount,
    expiresAt: Date.now() + TTL_MS,
  };
  pendingSets.set(setRef, record);
  return record;
}

export function getPendingInput(setRef: string, userId: string): PendingInputSet {
  const rec = pendingSets.get(setRef);
  if (!rec || Date.now() >= rec.expiresAt) {
    if (rec) pendingSets.delete(setRef);
    throw notFoundError("Large input set expired or not found.");
  }
  if (rec.userId !== userId) {
    throw notFoundError("Large input set not found.");
  }
  return rec;
}

export function deletePendingInput(setRef: string, userId: string): boolean {
  const rec = pendingSets.get(setRef);
  if (!rec || rec.userId !== userId) return false;
  return pendingSets.delete(setRef);
}
