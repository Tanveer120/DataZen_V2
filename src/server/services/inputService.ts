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
const TTL_MS = 30 * 60_000;
const pendingSets = new Map<string, PendingInputSet>();

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of pendingSets) {
    if (now >= v.expiresAt) pendingSets.delete(k);
  }
}, 5 * 60_000).unref();

export function parseLargeInputText(
  rawText: string,
  dataType: DataxDataType
): { values: Array<string | number>; duplicateCount: number; invalidCount: number } {
  const tokens = rawText
    .split(/[\r\n,;\t]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    throw validationError("Input set is empty.");
  }

  const seen = new Set<string | number>();
  const values: Array<string | number> = [];
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const tok of tokens) {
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
    } else {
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

  return { values, duplicateCount, invalidCount };
}

export function storePendingInput(
  userId: string,
  rawText: string,
  dataType: DataxDataType
): PendingInputSet {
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
