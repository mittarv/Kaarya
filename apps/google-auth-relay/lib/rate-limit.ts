export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterMs: number };

export type RateLimiter = {
  take: (key: string) => RateLimitResult;
};

/**
 * In-memory token bucket. Structured so a Redis-backed limiter can replace it later.
 */
export const createTokenBucketLimiter = (options: {
  capacity: number;
  refillPerSecond: number;
}): RateLimiter => {
  const buckets = new Map<string, { tokens: number; updatedAt: number }>();

  return {
    take: (key: string) => {
      const now = Date.now();
      const current = buckets.get(key) ?? {
        tokens: options.capacity,
        updatedAt: now,
      };
      const elapsedSec = (now - current.updatedAt) / 1000;
      const refilled = Math.min(
        options.capacity,
        current.tokens + elapsedSec * options.refillPerSecond,
      );
      if (refilled < 1) {
        const retryAfterMs = Math.ceil(((1 - refilled) / options.refillPerSecond) * 1000);
        buckets.set(key, { tokens: refilled, updatedAt: now });
        return { allowed: false, retryAfterMs };
      }
      buckets.set(key, { tokens: refilled - 1, updatedAt: now });
      return { allowed: true };
    },
  };
};

export const clientIp = (headers: Headers): string => {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
};
