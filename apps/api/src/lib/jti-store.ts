/**
 * Short-lived jti replay guard for relay tokens (90s expiry + small skew).
 * In-memory for v1; swap for Redis later if multi-instance API is needed.
 */
const seen = new Map<string, number>();

const prune = (now: number) => {
  for (const [jti, expiresAt] of seen) {
    if (expiresAt <= now) {
      seen.delete(jti);
    }
  }
};

export const consumeJti = (jti: string, ttlMs: number): boolean => {
  const now = Date.now();
  prune(now);
  if (seen.has(jti)) {
    return false;
  }
  seen.set(jti, now + ttlMs);
  return true;
};

/** Test helper */
export const resetJtiStore = () => {
  seen.clear();
};
