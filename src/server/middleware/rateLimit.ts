interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 10_000;

export function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, Bucket>();

  setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }, Math.min(windowMs, 60_000)).unref();

  return {
    check(key: string): { allowed: boolean; retryAfterSec?: number } {
      const now = Date.now();
      const existing = buckets.get(key);
      if (existing && now < existing.resetAt) {
        if (existing.count >= maxRequests) {
          return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000) };
        }
        existing.count++;
        return { allowed: true };
      }

      if (existing) {
        buckets.delete(key);
      } else if (buckets.size >= MAX_BUCKETS) {
        // Scan at most 256 oldest entries to reclaim expired buckets without O(N) DoS;
        // fail closed on brand-new unknown keys rather than evicting still-blocked attackers.
        let scanned = 0;
        let reclaimed = false;
        for (const [k, b] of buckets) {
          if (now >= b.resetAt) {
            buckets.delete(k);
            reclaimed = true;
            break;
          }
          if (++scanned >= 256) break;
        }
        if (!reclaimed) {
          return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)) };
        }
      }

      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true };
    },
  };
}
