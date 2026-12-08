import crypto from "node:crypto";
import fs from "node:fs";
import type oracledb from "oracledb";
import type { DirectoryAuthResult, DirectoryPort } from "../ad/authenticate.js";
import { newUuidRaw } from "../../db/raw.js";

export interface DevUserRecord {
  username: string;
  password: string;
  displayName: string;
  email?: string;
  department?: string;
  title?: string;
  objectGuid: string;
  objectSid: string;
  roles: string[];
}

function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Dev-only DirectoryPort backed by a local JSON file (`config/dev-users.json`).
 * Strictly disabled in production or when LDAP_ENABLED=true.
 */
export class LocalJsonDirectoryAdapter implements DirectoryPort {
  private readonly jsonPath: string;

  constructor(jsonPath: string) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("LocalJsonDirectoryAdapter is forbidden in production.");
    }
    this.jsonPath = jsonPath;
  }

  private loadUsers(): DevUserRecord[] {
    const raw = fs.readFileSync(this.jsonPath, "utf8");
    const parsed = JSON.parse(raw) as { users?: DevUserRecord[] };
    return Array.isArray(parsed.users) ? parsed.users : [];
  }

  async authenticate(username: string, password: string): Promise<DirectoryAuthResult> {
    if (process.env.NODE_ENV === "production") {
      throw new Error("LocalJsonDirectoryAdapter is forbidden in production.");
    }
    const sam = username.trim().toLowerCase();
    const user = this.loadUsers().find((u) => u.username.toLowerCase() === sam);
    if (!user || !timingSafeEqualsString(password, user.password)) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: "AUTH_INVALID_CREDENTIALS",
        message: "Incorrect username or password.",
        subCode: null,
      };
    }

    return {
      ok: true,
      user: {
        objectGuid: user.objectGuid,
        objectSid: user.objectSid,
        dn: `DEV_LOCAL,CN=${user.username}`,
        samAccountName: user.username,
        userPrincipalName: `${user.username}@dev.local`,
        displayName: user.displayName,
        email: user.email ?? null,
        department: user.department ?? null,
        title: user.title ?? null,
        groupSids: user.roles.map((r) => `DEV_ROLE:${r}`),
      },
    };
  }
}

/**
 * In local dev mode (non-prod, LDAP_ENABLED=false), ensures DZ_USER_ROLE_OVERRIDES
 * has GRANT rows matching the roles declared in config/dev-users.json.
 */
export async function syncDevUserRoleOverrides(
  conn: oracledb.Connection,
  userIdRaw: Buffer,
  groupSids: string[]
): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  const roleCodes = groupSids
    .filter((s) => s.startsWith("DEV_ROLE:"))
    .map((s) => s.slice("DEV_ROLE:".length).toUpperCase());

  for (const code of roleCodes) {
    const roleRes = await conn.execute<{ ROLE_ID: Buffer }>(
      `SELECT ROLE_ID FROM DZ_ROLES WHERE UPPER(ROLE_CODE) = :1 AND IS_ACTIVE = 'Y'`,
      [code]
    );
    const roleIdRaw = roleRes.rows?.[0]?.ROLE_ID;
    if (!roleIdRaw) continue;

    const existing = await conn.execute<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM DZ_USER_ROLE_OVERRIDES WHERE USER_ID = :1 AND ROLE_ID = :2`,
      [userIdRaw, roleIdRaw]
    );
    if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
      const { raw } = newUuidRaw();
      await conn.execute(
        `INSERT INTO DZ_USER_ROLE_OVERRIDES (OVERRIDE_ID, USER_ID, ROLE_ID, EFFECT, REASON)
         VALUES (:1, :2, :3, 'GRANT', 'Dev local JSON credential role')`,
        [raw, userIdRaw, roleIdRaw]
      );
    }
  }
}
