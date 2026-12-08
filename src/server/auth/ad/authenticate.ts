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

export class AdDirectoryAdapter implements DirectoryPort {
  async authenticate(username: string, password: string): Promise<DirectoryAuthResult> {
    const env = getEnv();
    const safeUser = escapeFilter(username.trim());
    const baseFilter = validateStaticUserFilter(env.LDAP_USER_FILTER);
    const filter = `(&${baseFilter}(|(sAMAccountName=${safeUser})(userPrincipalName=${safeUser})))`;

    try {
      return await withServiceClient(async (serviceClient) => {
        const { searchEntries } = await serviceClient.search(env.LDAP_USER_SEARCH_BASE ?? "", {
          scope: "sub",
          filter,
          attributes: [...USER_ATTRIBUTES],
          explicitBufferAttributes: ["objectGUID", "objectSid"],
          sizeLimit: 2,
        });

        if (searchEntries.length === 0) {
          // Timing-parity throwaway bind against non-existent DN
          const url = getLdapUrls()[0];
          if (url) {
            const dummy = await createLdapClient(url);
            await dummy.bind("CN=__nonexistent__,DC=invalid", password).catch(() => {});
            await dummy.unbind().catch(() => {});
          }
          return {
            ok: false,
            httpStatus: 401,
            errorCode: "AUTH_INVALID_CREDENTIALS",
            message: "Incorrect username or password.",
            subCode: "525",
          };
        }

        if (searchEntries.length > 1) {
          return {
            ok: false,
            httpStatus: 403,
            errorCode: "AUTH_DIRECTORY_AMBIGUOUS",
            message: "Multiple directory accounts matched. Contact IT.",
            subCode: null,
          };
        }

        const entry = searchEntries[0]!;
        const dn = String(entry.distinguishedName ?? entry.dn ?? "");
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

        // Verify user password via dedicated short-lived bind
        const url = getLdapUrls()[0]!;
        const userClient = await createLdapClient(url);
        try {
          await userClient.bind(dn, password);
        } catch (bindErr) {
          const mapped = parseAdBindError(bindErr);
          return { ok: false, ...mapped };
        } finally {
          await userClient.unbind().catch(() => {});
        }

        const groupSids = await resolveTokenGroupSids(
          serviceClient,
          dn,
          entry.whenChanged ? String(entry.whenChanged) : undefined
        );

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
      const mapped = parseAdBindError(err);
      return { ok: false, ...mapped };
    }
  }
}
