import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type oracledb from "oracledb";
import { closePool, withConnection } from "../../src/server/db/pool.js";
import { withServiceClient } from "../../src/server/auth/ad/client.js";
import { escapeFilter } from "../../src/server/auth/ad/filter.js";
import { getEnv } from "../../src/server/config/env.js";

export interface DirectoryUserLookupResult {
  username: string;
  adObjectGuid: string;
  displayName: string;
}

export interface UserLookupPort {
  lookupByUsername(username: string): Promise<DirectoryUserLookupResult | null>;
}

export interface ReconciledUserEntry {
  v1UserId: number;
  v1Username: string;
  adMatched: boolean;
  adSamAccountName: string | null;
  adObjectGuid: string | null;
  adDisplayName: string | null;
  status: "MATCHED" | "UNMATCHED" | "ERROR";
  errorMessage?: string | null;
}

export function escapeMarkdownCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return String(val)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\r\n]+/g, " ");
}

export async function reconcileV1Users(
  conn: oracledb.Connection,
  directory: UserLookupPort,
  v1Schema = process.env.V1_SCHEMA ?? "RPTAPP"
): Promise<ReconciledUserEntry[]> {
  if (!/^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(v1Schema.trim())) {
    throw new Error(`Invalid V1_SCHEMA identifier: ${v1Schema}`);
  }
  const safeSchema = v1Schema.trim().toUpperCase();
  const res = await conn.execute<{ USER_ID: number; USERNAME: string }>(
    `SELECT USER_ID, USERNAME FROM ${safeSchema}.USERS ORDER BY USER_ID`
  );

  const entries: ReconciledUserEntry[] = [];
  for (const row of res.rows ?? []) {
    try {
      const adUser = await directory.lookupByUsername(row.USERNAME);
      if (adUser) {
        entries.push({
          v1UserId: row.USER_ID,
          v1Username: row.USERNAME,
          adMatched: true,
          adSamAccountName: adUser.username,
          adObjectGuid: adUser.adObjectGuid,
          adDisplayName: adUser.displayName,
          status: "MATCHED",
        });
      } else {
        entries.push({
          v1UserId: row.USER_ID,
          v1Username: row.USERNAME,
          adMatched: false,
          adSamAccountName: null,
          adObjectGuid: null,
          adDisplayName: null,
          status: "UNMATCHED",
        });
      }
    } catch (err) {
      entries.push({
        v1UserId: row.USER_ID,
        v1Username: row.USERNAME,
        adMatched: false,
        adSamAccountName: null,
        adObjectGuid: null,
        adDisplayName: null,
        status: "ERROR",
        errorMessage: err instanceof Error ? err.message : "AD lookup failed",
      });
    }
  }

  return entries;
}

export function renderCutoverUserMapMarkdown(entries: ReconciledUserEntry[]): string {
  const matched = entries.filter((e) => e.status === "MATCHED").length;
  const errors = entries.filter((e) => e.status === "ERROR").length;
  const unmatched = entries.filter((e) => e.status === "UNMATCHED").length;
  const lines = [
    "# v1 -> v2 Cutover User Reconciliation Map",
    "",
    `- Total v1 users: ${entries.length}`,
    `- Matched in AD: ${matched}`,
    `- Unmatched (require manual mapping or archival): ${unmatched}`,
    `- Lookup errors: ${errors}`,
    "",
    "| v1 User ID | v1 Username | Status | AD sAMAccountName | AD Object GUID | Display Name | Error |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...entries.map(
      (e) =>
        `| ${escapeMarkdownCell(e.v1UserId)} | ${escapeMarkdownCell(e.v1Username)} | ${escapeMarkdownCell(e.status)} | ${escapeMarkdownCell(e.adSamAccountName)} | ${escapeMarkdownCell(e.adObjectGuid)} | ${escapeMarkdownCell(e.adDisplayName)} | ${escapeMarkdownCell(e.errorMessage)} |`
    ),
    "",
  ];
  return lines.join("\n");
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (isMain) {
  const outPath = path.resolve("docs/cutover-user-map.md");
  const env = getEnv();
  const directory: UserLookupPort = {
    async lookupByUsername(username: string) {
      return withServiceClient(async (client) => {
        const res = await client.search(env.LDAP_USER_SEARCH_BASE ?? "", {
          scope: "sub",
          filter: `(&(objectClass=user)(sAMAccountName=${escapeFilter(username)}))`,
          attributes: ["sAMAccountName", "objectGUID", "displayName"],
        });
        if (res.searchEntries.length > 1) {
          throw new Error(`Ambiguous AD lookup: ${res.searchEntries.length} accounts matched.`);
        }
        const entry = res.searchEntries[0];
        if (!entry) return null;
        const guid =
          Buffer.isBuffer(entry.objectGUID) && entry.objectGUID.length === 16
            ? entry.objectGUID
                .toString("hex")
                .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
            : String(entry.objectGUID ?? "");
        return {
          username: String(entry.sAMAccountName ?? username),
          adObjectGuid: guid,
          displayName: String(entry.displayName ?? username),
        };
      });
    },
  };
  withConnection((conn) => reconcileV1Users(conn, directory))
    .then(async (entries) => {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, renderCutoverUserMapMarkdown(entries), "utf8");
      console.log(`Wrote ${entries.length} reconciled users to ${outPath}`);
      await closePool();
    })
    .catch(async (err) => {
      console.error("User reconciliation failed:", err);
      await closePool().catch(() => { });
      process.exit(1);
    });
}
