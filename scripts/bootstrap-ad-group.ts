import "dotenv/config";
import oracledb from "oracledb";
import { newUuidRaw } from "../src/server/db/raw.js";
import { insertAuditEvent } from "../src/server/services/auditService.js";

/**
 * Seeds the initial SYS_ADMIN AD group mapping before first sign-in.
 * Usage:
 *   AD_GROUP_SID="S-1-5-21-..." AD_GROUP_NAME="DataZen Admins" npx tsx scripts/bootstrap-ad-group.ts
 */
async function main() {
  const sid = process.env.AD_GROUP_SID;
  const name = process.env.AD_GROUP_NAME || "DataZen System Admins";
  const dn = process.env.AD_GROUP_DN || null;

  if (!sid || !/^S-1-\d+(-\d+)+$/.test(sid)) {
    throw new Error("AD_GROUP_SID (e.g. S-1-5-21-...) environment variable is required");
  }
  if (!process.env.ORACLE_USER || !process.env.ORACLE_PASSWORD) {
    throw new Error("ORACLE_USER and ORACLE_PASSWORD environment variables are required.");
  }

  const conn = await oracledb.getConnection({
    user: process.env.ORACLE_USER!,
    password: process.env.ORACLE_PASSWORD!,
    connectString: `${process.env.ORACLE_HOST ?? "localhost"}:${process.env.ORACLE_PORT ?? "1521"}/${process.env.ORACLE_SERVICE ?? "XEPDB1"}`,
  });

  try {
    const roleRes = await conn.execute<{ ROLE_ID: Buffer }>(
      `SELECT ROLE_ID FROM DZ_ROLES WHERE UPPER(ROLE_CODE) = 'SYS_ADMIN'`,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    const roleId = roleRes.rows?.[0]?.ROLE_ID;
    if (!roleId) {
      throw new Error("SYS_ADMIN role not found. Run `npm run migrate` first.");
    }

    const { raw: mappingId } = newUuidRaw();
    await conn.execute(
      `MERGE INTO DZ_AD_GROUP_ROLE_MAPPINGS m
       USING (SELECT :1 AS SID, :2 AS ROLE_ID FROM DUAL) s
       ON (m.AD_GROUP_SID = s.SID AND m.ROLE_ID = s.ROLE_ID)
       WHEN MATCHED THEN UPDATE SET m.IS_ACTIVE = 'Y', m.AD_GROUP_NAME = :3, m.AD_GROUP_DN = :4
       WHEN NOT MATCHED THEN INSERT (MAPPING_ID, AD_GROUP_SID, AD_GROUP_DN, AD_GROUP_NAME, ROLE_ID, IS_ACTIVE)
         VALUES (:5, :6, :7, :8, :9, 'Y')`,
      [sid, roleId, name, dn, mappingId, sid, dn, name, roleId]
    );
    await insertAuditEvent(
      conn,
      {
        eventCategory: "ADMIN",
        eventType: "ADMIN_AD_GROUP_MAPPED",
        actorUsername: "bootstrap-cli",
        targetType: "AD_GROUP_MAPPING",
        targetId: sid,
        targetLabel: `${name} -> SYS_ADMIN`,
        detail: { adGroupSid: sid, adGroupName: name, roleCode: "SYS_ADMIN" },
      },
      { commit: false }
    );
    await conn.commit();
    console.log(`Mapped AD group '${name}' (${sid}) -> SYS_ADMIN`);
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error("Bootstrap AD group failed:", err);
  process.exit(1);
});
