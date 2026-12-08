import { describe, it, expect } from "vitest";
import { escapeFilter, validateStaticUserFilter } from "../../src/server/auth/ad/filter.js";
import { sidToString } from "../../src/server/auth/ad/sid.js";
import { parseAdBindError } from "../../src/server/auth/ad/errors.js";
import { parseAccountControl, UAC_ACCOUNTDISABLE, UAC_LOCKOUT, UAC_PASSWORD_EXPIRED } from "../../src/server/auth/ad/attrs.js";
import { resolveEffectivePermissions } from "../../src/server/auth/permissions.js";

describe("Phase 2 — Active Directory Security & Mapping Unit Tests", () => {
  it("escapes 12 hostile LDAP injection payloads per RFC 4515", () => {
    const hostile = [
      "*",
      "*)(objectClass=*)",
      ")(|(sAMAccountName=admin)",
      "admin\\*",
      "user(name)",
      "a/b/c",
      "CN=Admin,OU=IT",
      "*)(uid=*))(|(uid=*",
      "jsmith)(!(userAccountControl:1.2.840.113556.1.4.803:=2))",
      "\\2a\\28\\29",
      "domain\\jsmith",
      "test*()",
    ];
    for (const payload of hostile) {
      const escaped = escapeFilter(payload);
      expect(escaped).not.toMatch(/(?<!\\)[*()]/);
    }

    expect(() => escapeFilter("admin\0")).toThrow();
    expect(() => escapeFilter("")).toThrow();
    expect(() => escapeFilter("a".repeat(257))).toThrow();
    expect(() => validateStaticUserFilter("objectClass=user")).toThrow();
  });

  it("converts binary AD SIDs to canonical S-1-... strings", () => {
    // S-1-5-21-100-200-300-513
    const buf = Buffer.alloc(28);
    buf[0] = 1;
    buf[1] = 5;
    buf.writeUIntBE(5, 2, 6);
    buf.writeUInt32LE(21, 8);
    buf.writeUInt32LE(100, 12);
    buf.writeUInt32LE(200, 16);
    buf.writeUInt32LE(300, 20);
    buf.writeUInt32LE(513, 24);
    expect(sidToString(buf)).toBe("S-1-5-21-100-200-300-513");

    // S-1-1-0 (Everyone)
    const everyone = Buffer.alloc(12);
    everyone[0] = 1;
    everyone[1] = 1;
    everyone.writeUIntBE(1, 2, 6);
    everyone.writeUInt32LE(0, 8);
    expect(sidToString(everyone)).toBe("S-1-1-0");

    expect(() => sidToString(Buffer.alloc(4))).toThrow();
  });

  it("maps AD bind sub-codes and collapses 525/52e to prevent user enumeration", () => {
    const r525 = parseAdBindError(new Error("80090308: LdapErr: DSID-0C090447, comment: AcceptSecurityContext error, data 525, v3839"));
    const r52e = parseAdBindError(new Error("80090308: LdapErr: DSID-0C090447, comment: AcceptSecurityContext error, data 52e, v3839"));
    expect(r525.httpStatus).toBe(401);
    expect(r52e.httpStatus).toBe(401);
    expect(r525.message).toBe(r52e.message);

    expect(parseAdBindError(new Error("data 533")).errorCode).toBe("AUTH_ACCOUNT_DISABLED");
    expect(parseAdBindError(new Error("data 775")).httpStatus).toBe(423);
    expect(parseAdBindError(new Error("data 532")).errorCode).toBe("AUTH_PASSWORD_EXPIRED");
    expect(parseAdBindError(new Error("data 773")).errorCode).toBe("AUTH_PASSWORD_CHANGE_REQUIRED");
    expect(parseAdBindError(new Error("connect ECONNREFUSED")).httpStatus).toBe(503);
  });

  it("reads lockout from msDS-User-Account-Control-Computed", () => {
    const flags = parseAccountControl(512, UAC_LOCKOUT);
    expect(flags.disabled).toBe(false);
    expect(flags.locked).toBe(true);

    const disabled = parseAccountControl(512 | UAC_ACCOUNTDISABLE | UAC_PASSWORD_EXPIRED, 0);
    expect(disabled.disabled).toBe(true);
    expect(disabled.passwordExpired).toBe(true);
  });

  it("applies (groupMappings U GRANT) \\ DENY so DENY always wins", () => {
    const res = resolveEffectivePermissions(
      [
        { roleCode: "USER", permissions: ["report.run"] },
        { roleCode: "REPORT_ADMIN", permissions: ["report.create", "report.run"] },
      ],
      [
        { roleCode: "AUDITOR", effect: "GRANT", permissions: ["audit.view"] },
        { roleCode: "REPORT_ADMIN", effect: "DENY", permissions: ["report.create", "report.run"] },
      ]
    );
    expect(res.roleCodes).toEqual(["AUDITOR", "USER"]);
    expect(res.permissions).toEqual(["audit.view", "report.run"]);
  });
});
