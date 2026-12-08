interface Bucket {
  count: number;
  resetAt: number;
}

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
      if (!existing || now >= existing.resetAt) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return { allowed: true };
      }
      if (existing.count >= maxRequests) {
        return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000) };
      }
      existing.count++;
      return { allowed: true };
    },
  };
}
