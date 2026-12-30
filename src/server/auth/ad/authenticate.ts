import { getEnv } from "../../config/env.js";
import { createLdapClient, getLdapUrls, withServiceClient } from "./client.js";
import { escapeFilter, validateStaticUserFilter } from "./filter.js";
import { USER_ATTRIBUTES, parseAccountControl } from "./attrs.js";
import { parseAdBindError } from "./errors.js";
import { resolveTokenGroupSids } from "./groupResolver.js";
import { sidToString } from "./sid.js";

export interface DirectoryUser {
  objectGuid: string;
  objectSid: string;
  dn: string;
  samAccountName: string;
  userPrincipalName: string | null;
  displayName: string;
  email: string | null;
  department: string | null;
  title: string | null;
  groupSids: string[];
}

export type DirectoryAuthResult =
  | { ok: true; user: DirectoryUser }
  | { ok: false; httpStatus: number; errorCode: string; message: string; subCode: string | null };

export interface DirectoryPort {
  authenticate(username: string, password: string): Promise<DirectoryAuthResult>;
}

function guidBufferToUuid(val: unknown): string {
  if (Buffer.isBuffer(val) && val.length === 16) {
    const hex = val.toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }
  return String(val ?? "");
}

function genericAuthFailure(subCode: string | null = null): DirectoryAuthResult {
  return {
    ok: false,
    httpStatus: 401,
    errorCode: "AUTH_INVALID_CREDENTIALS",
    message: "Incorrect username or password.",
    subCode,
  };
}

export class AdDirectoryAdapter implements DirectoryPort {
  async authenticate(username: string, password: string): Promise<DirectoryAuthResult> {
    if (!password || password.length === 0) {
      return genericAuthFailure(null);
    }

    const env = getEnv();
    try {
      const safeUser = escapeFilter(username.trim());
      const baseFilter = validateStaticUserFilter(env.LDAP_USER_FILTER);
      const filter = `(&${baseFilter}(|(sAMAccountName=${safeUser})(userPrincipalName=${safeUser})))`;

      return await withServiceClient(async (serviceClient, boundUrl) => {
        const { searchEntries } = await serviceClient.search(env.LDAP_USER_SEARCH_BASE ?? "", {
          scope: "sub",
          filter,
          attributes: [...USER_ATTRIBUTES],
          explicitBufferAttributes: ["objectGUID", "objectSid"],
          sizeLimit: 2,
        });

        const url = boundUrl || getLdapUrls()[0]!;
        if (searchEntries.length !== 1) {
          return genericAuthFailure("525");
        }

        const entry = searchEntries[0]!;
        const dn = String(entry.distinguishedName ?? entry.dn ?? "").trim();
        if (!dn) {
          return genericAuthFailure("525");
        }

        // Always verify password via dedicated bind BEFORE revealing any account-state error
        const userClient = await createLdapClient(url);
        try {
          await userClient.bind(dn, password);
        } catch (bindErr) {
          const mapped = parseAdBindError(bindErr);
          if (mapped.subCode === "525" || mapped.subCode === "52e" || mapped.httpStatus === 503) {
            return { ok: false, ...mapped };
          }
          // Collapse pre-auth state subcodes (533/775/532) into generic 401 message to prevent enumeration
          return genericAuthFailure(mapped.subCode);
        } finally {
          await userClient.unbind().catch(() => {});
        }

        // Post-authentication account control check (only reached after valid password bind)
        const flags = parseAccountControl(
          entry.userAccountControl as string | number | undefined,
          entry["msDS-User-Account-Control-Computed"] as string | number | undefined
        );
        if (flags.disabled) {
          return {
            ok: false,
            httpStatus: 403,
            errorCode: "AUTH_ACCOUNT_DISABLED",
            message: "Your domain account is disabled. Contact IT.",
            subCode: "533",
          };
        }
        if (flags.locked) {
          return {
            ok: false,
            httpStatus: 423,
            errorCode: "AUTH_ACCOUNT_LOCKED",
            message: "Your domain account is locked. Contact IT or wait for the lockout period to expire.",
            subCode: "775",
          };
        }
        if (flags.passwordExpired) {
          return {
            ok: false,
            httpStatus: 403,
            errorCode: "AUTH_PASSWORD_EXPIRED",
            message: "Your domain password has expired. Change it on a domain-joined computer or via the IT portal, then try again.",
            subCode: "532",
          };
        }

        const groupSids = await resolveTokenGroupSids(serviceClient, dn);

        return {
          ok: true,
          user: {
            objectGuid: guidBufferToUuid(entry.objectGUID),
            objectSid: Buffer.isBuffer(entry.objectSid) ? sidToString(entry.objectSid) : String(entry.objectSid ?? ""),
            dn,
            samAccountName: String(entry.sAMAccountName ?? username),
            userPrincipalName: entry.userPrincipalName ? String(entry.userPrincipalName) : null,
            displayName: String(entry.displayName ?? entry.sAMAccountName ?? username),
            email: entry.mail ? String(entry.mail) : null,
            department: entry.department ? String(entry.department) : null,
            title: entry.title ? String(entry.title) : null,
            groupSids,
          },
        };
      });
    } catch (err) {
      if (err instanceof Error && err.message === "Invalid LDAP filter input") {
        return genericAuthFailure(null);
      }
      const mapped = parseAdBindError(err);
      return { ok: false, ...mapped };
    }
  }
}
