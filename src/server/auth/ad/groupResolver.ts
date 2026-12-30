import type { Client } from "ldapts";
import { sidToString } from "./sid.js";

/**
 * Resolve transitive AD group SIDs for a user DN via fresh base-scope tokenGroups search.
 * Intentionally uncached on authentication so AD group revocations take effect immediately.
 */
export async function resolveTokenGroupSids(
  client: Client,
  userDn: string,
  _whenChanged?: string
): Promise<string[]> {
  const { searchEntries } = await client.search(userDn, {
    scope: "base",
    filter: "(objectClass=*)",
    attributes: ["tokenGroups"],
    explicitBufferAttributes: ["tokenGroups"],
  });

  const entry = searchEntries[0];
  const rawGroups = entry?.tokenGroups;
  const buffers = Array.isArray(rawGroups) ? rawGroups : rawGroups ? [rawGroups] : [];
  return buffers.filter((b): b is Buffer => Buffer.isBuffer(b)).map(sidToString);
}
