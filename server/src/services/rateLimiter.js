/**
 * Sliding-window rate limiter supporting in-memory timestamps or shared Redis sorted sets.
 * Supports non-consuming pre-checks (`peek`) plus atomic `checkAndConsume` so blocked (422)
 * messages don't unexpectedly exhaust accepted-message quotas in sequential tests.
 */
export function createRateLimiter({ limit = 5, windowMs = 10000, redis = null } = {}) {
  const buckets = new Map();

  async function peek(key, now = Date.now()) {
    if (redis) {
      const redisKey = `krikbuzz:rl:${key}`;
      const windowStart = now - windowMs;
      try {
        await redis.zremrangebyscore(redisKey, 0, windowStart);
        const count = await redis.zcard(redisKey);
        if (count >= limit) {
          const oldest = await redis.zrange(redisKey, 0, 0, 'WITHSCORES');
          const oldestScore = Number(oldest?.[1] || now);
          return {
            allowed: false,
            remaining: 0,
            retryAfterSec: Math.ceil(Math.max(250, oldestScore + windowMs - now) / 1000)
          };
        }
        return { allowed: true, remaining: Math.max(0, limit - count), retryAfterSec: 0 };
      } catch {
        // Fallback cleanly to memory check below.
      }
    }

    const cutoff = now - windowMs;
    const active = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    buckets.set(key, active);
    if (active.length >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(Math.max(250, active[0] + windowMs - now) / 1000)
      };
    }
    return { allowed: true, remaining: Math.max(0, limit - active.length), retryAfterSec: 0 };
  }

  async function checkAndConsume(key, now = Date.now()) {
    if (redis) {
      const redisKey = `krikbuzz:rl:${key}`;
      const windowStart = now - windowMs;
      const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

      const countScript = `
        redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1])
        local count = redis.call('ZCARD', KEYS[1])
        if count >= tonumber(ARGV[2]) then
          local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
          return {0, count, oldest[2] or ARGV[3]}
        end
        redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
        redis.call('PEXPIRE', KEYS[1], ARGV[5])
        return {1, count + 1, 0}
      `;
      try {
        const res = await redis.eval(
          countScript,
          1,
          redisKey,
          String(windowStart),
          String(limit),
          String(now),
          member,
          String(windowMs + 1000)
        );
        const allowed = Number(res[0]) === 1;
        const used = Number(res[1]);
        const oldestScore = Number(res[2]);
        const retryAfterMs = allowed ? 0 : Math.max(250, oldestScore + windowMs - now);
        return {
          allowed,
          remaining: Math.max(0, limit - used),
          retryAfterSec: Math.ceil(retryAfterMs / 1000)
        };
      } catch {
        // Fall back to local sliding window if Redis command fails transiently.
      }
    }

    const cutoff = now - windowMs;
    const prev = buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      const oldest = active[0];
      const retryAfterMs = Math.max(250, oldest + windowMs - now);
      buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000)
      };
    }

    active.push(now);
    buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      retryAfterSec: 0
    };
  }

  return { peek, checkAndConsume };
}
