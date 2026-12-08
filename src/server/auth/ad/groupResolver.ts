import type { Client } from "ldapts";
import { sidToString } from "./sid.js";

const groupCache = new Map<string, { sids: string[]; expiresAt: number }>();

/**
 * Resolve transitive AD group SIDs for a user DN via base-scope tokenGroups search.
 * Cached briefly by (dn + whenChanged) to avoid repeated lookups on rapid re-auth.
 */
export async function resolveTokenGroupSids(
  client: Client,
  userDn: string,
  whenChanged?: string
): Promise<string[]> {
  const cacheKey = `${userDn}::${whenChanged ?? ""}`;
  const cached = groupCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.sids;
  }

  const { searchEntries } = await client.search(userDn, {
    scope: "base",
    filter: "(objectClass=*)",
    attributes: ["tokenGroups"],
    explicitBufferAttributes: ["tokenGroups"],
  });

  const entry = searchEntries[0];
  const rawGroups = entry?.tokenGroups;
  const buffers = Array.isArray(rawGroups) ? rawGroups : rawGroups ? [rawGroups] : [];
  const sids = buffers.filter((b): b is Buffer => Buffer.isBuffer(b)).map(sidToString);

  if (groupCache.size > 500) groupCache.clear();
  groupCache.set(cacheKey, { sids, expiresAt: Date.now() + 5 * 60_000 });
  return sids;
}
