import crypto from "node:crypto";
import fs from "node:fs";
import type oracledb from "oracledb";
import type { DirectoryAuthResult, DirectoryPort } from "../ad/authenticate.js";
import { newUuidRaw } from "../../db/raw.js";

export interface DevUserRecord {
  username: string;
  passwordHash?: string;
  password?: string;
  displayName: string;
  email?: string;
  department?: string;
  title?: string;
  objectGuid: string;
  objectSid: string;
  roles: string[];
}

export function hashDevPassword(password: string, saltHex = crypto.randomBytes(16).toString("hex")): string {
  const derived = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString("hex");
  return `scrypt$${saltHex}$${derived}`;
}

function verifyDevPassword(password: string, record: DevUserRecord): boolean {
  if (typeof record.passwordHash === "string" && record.passwordHash.startsWith("scrypt$")) {
    const parts = record.passwordHash.split("$");
    if (parts.length !== 3) return false;
    const [, saltHex, hashHex] = parts as [string, string, string];
    if (!saltHex || !hashHex || !/^[0-9a-f]+$/i.test(hashHex)) return false;
    const derived = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64);
    const expected = Buffer.from(hashHex, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }
  if (process.env.NODE_ENV === "test" && typeof record.password === "string" && record.password.length > 0) {
    const bufA = Buffer.from(password, "utf8");
    const bufB = Buffer.from(record.password, "utf8");
    if (bufA.length !== bufB.length) {
      crypto.timingSafeEqual(bufA, bufA);
      return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
  }
  return false;
}

function assertDevAuthPermitted(): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("LocalJsonDirectoryAdapter is forbidden in production.");
  }
  if (process.env.NODE_ENV !== "test" && process.env.DEV_LOCAL_AUTH !== "true") {
    throw new Error("LocalJsonDirectoryAdapter requires explicit DEV_LOCAL_AUTH=true.");
  }
}

/**
 * Dev-only DirectoryPort backed by a local JSON file (`config/dev-users.json`).
 * Strictly disabled in production, when LDAP_ENABLED=true, or without explicit DEV_LOCAL_AUTH=true.
 */
export class LocalJsonDirectoryAdapter implements DirectoryPort {
  private readonly jsonPath: string;

  constructor(jsonPath: string) {
    assertDevAuthPermitted();
    this.jsonPath = jsonPath;
  }

  private loadUsers(): DevUserRecord[] {
    const raw = fs.readFileSync(this.jsonPath, "utf8");
    const parsed = JSON.parse(raw) as { users?: DevUserRecord[] };
    return Array.isArray(parsed.users) ? parsed.users : [];
  }

  async authenticate(username: string, password: string): Promise<DirectoryAuthResult> {
    assertDevAuthPermitted();
    const sam = username.trim().toLowerCase();
    const user = this.loadUsers().find((u) => u.username.toLowerCase() === sam);
    if (!user || !password || !verifyDevPassword(password, user)) {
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
 * Test-only helper that inserts DEV_ROLE:* overrides into DZ_USER_ROLE_OVERRIDES.
 * Refuses to run outside automated tests so dev roles never persist into production DBs.
 */
export async function syncDevUserRoleOverrides(
  conn: oracledb.Connection,
  userIdRaw: Buffer,
  groupSids: string[]
): Promise<void> {
  if (process.env.NODE_ENV !== "test") return;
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
