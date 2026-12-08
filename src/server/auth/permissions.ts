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

interface CachedSessionState {
  appEnabled: boolean;
  revoked: boolean;
  permissionEpoch: number;
  permissions: string[];
  expiresAt: number;
}

const sessionCache = new Map<string, CachedSessionState>();

export function getCachedSession(sid: string): CachedSessionState | null {
  const entry = sessionCache.get(sid);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    sessionCache.delete(sid);
    return null;
  }
  return entry;
}

export function setCachedSession(sid: string, state: Omit<CachedSessionState, "expiresAt">, ttlSec = 60): void {
  if (sessionCache.size >= 500) {
    const firstKey = sessionCache.keys().next().value;
    if (firstKey) sessionCache.delete(firstKey);
  }
  sessionCache.set(sid, { ...state, expiresAt: Date.now() + ttlSec * 1000 });
}

export function invalidateCachedSession(sid: string): void {
  sessionCache.delete(sid);
}

export function clearAllSessionCache(): void {
  sessionCache.clear();
}
