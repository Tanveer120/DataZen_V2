export interface RoleMappingInput {
  roleCode: string;
  permissions: string[];
}

export interface UserOverrideInput {
  roleCode: string;
  effect: "GRANT" | "DENY";
  permissions: string[];
}

/**
 * Pure effective-role & permission resolver:
 * roles = (groupMappings ∪ GRANT_overrides) \ DENY_overrides
 */
export function resolveEffectivePermissions(
  mappedRoles: RoleMappingInput[],
  overrides: UserOverrideInput[]
): { roleCodes: string[]; permissions: string[] } {
  const roleMap = new Map<string, string[]>();

  for (const r of mappedRoles) {
    roleMap.set(r.roleCode, r.permissions);
  }
  for (const o of overrides) {
    if (o.effect === "GRANT") {
      roleMap.set(o.roleCode, o.permissions);
    }
  }
  for (const o of overrides) {
    if (o.effect === "DENY") {
      roleMap.delete(o.roleCode);
    }
  }

  const permSet = new Set<string>();
  for (const perms of roleMap.values()) {
    for (const p of perms) permSet.add(p);
  }

  return {
    roleCodes: [...roleMap.keys()].sort(),
    permissions: [...permSet].sort(),
  };
}

export interface CachedSessionState {
  userId?: string;
  appEnabled: boolean;
  directoryDisabled: boolean;
  revoked: boolean;
  expiresAtMs: number;
  permissionEpoch: number;
  permissions: string[];
  expiresAt: number;
}

const MAX_SESSION_CACHE_ENTRIES = 2000;
const sessionCache = new Map<string, CachedSessionState>();
let cacheGeneration = 0;

export function getSessionCacheGeneration(): number {
  return cacheGeneration;
}

export function getCachedSession(sid: string): CachedSessionState | null {
  const entry = sessionCache.get(sid);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    sessionCache.delete(sid);
    return null;
  }
  return entry;
}

export function setCachedSession(
  sid: string,
  state: Omit<CachedSessionState, "expiresAt">,
  ttlSec = 15,
  expectedGeneration?: number
): void {
  if (expectedGeneration !== undefined && expectedGeneration !== cacheGeneration) {
    return;
  }
  const now = Date.now();
  if (sessionCache.size >= MAX_SESSION_CACHE_ENTRIES) {
    for (const [k, v] of sessionCache) {
      if (now >= v.expiresAt) sessionCache.delete(k);
    }
    if (sessionCache.size >= MAX_SESSION_CACHE_ENTRIES) {
      const firstKey = sessionCache.keys().next().value;
      if (firstKey) sessionCache.delete(firstKey);
    }
  }
  sessionCache.set(sid, { ...state, expiresAt: now + ttlSec * 1000 });
}

export function invalidateCachedSession(sid: string): void {
  cacheGeneration++;
  sessionCache.delete(sid);
}

export function invalidateCachedUserSessions(userId: string): void {
  cacheGeneration++;
  const normalized = userId.toLowerCase();
  for (const [sid, entry] of sessionCache) {
    if (!entry.userId || entry.userId.toLowerCase() === normalized) {
      sessionCache.delete(sid);
    }
  }
}

export function clearAllSessionCache(): void {
  cacheGeneration++;
  sessionCache.clear();
}
