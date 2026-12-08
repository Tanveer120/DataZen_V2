import crypto from "node:crypto";

/**
 * Convert a canonical UUID string (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
 * into a 16-byte Buffer for Oracle RAW(16).
 */
export function uuidToRaw(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) {
    throw new Error(`Invalid UUID string: ${uuid}`);
  }
  return Buffer.from(hex, "hex");
}

/**
 * Convert an Oracle RAW(16) Buffer back to canonical lowercase UUID string.
 */
export function rawToUuid(buf: Buffer): string {
  if (!Buffer.isBuffer(buf) || buf.length !== 16) {
    throw new Error(`Expected 16-byte Buffer for RAW(16), got length ${buf?.length ?? "null"}`);
  }
  const hex = buf.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function newUuidRaw(): { uuid: string; raw: Buffer } {
  const uuid = crypto.randomUUID();
  return { uuid, raw: uuidToRaw(uuid) };
}
