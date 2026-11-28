import {AppError} from '../src/lib/errors/app-error.ts';
import {getServerEnv} from './env.ts';

export interface RateLimitPolicy {
  routeKey: string;
  maxRequests: number;
  windowMs: number;
  failClosed?: boolean;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  resetAtEpochMs: number;
  backend: 'redis-rest' | 'in-memory-fallback';
}

interface RateLimitStoreAdapter {
  readonly backend: 'redis-rest' | 'in-memory-fallback';
  incrementAndCheck(
    key: string,
    maxRequests: number,
    windowMs: number,
    failClosed: boolean,
  ): Promise<RateLimitCheckResult>;
}

class InMemorySlidingWindowStore implements RateLimitStoreAdapter {
  readonly backend = 'in-memory-fallback' as const;
  private buckets = new Map<string, number[]>();

  async incrementAndCheck(
    key: string,
    maxRequests: number,
    windowMs: number,
  ): Promise<RateLimitCheckResult> {
    const now = Date.now();
    if (this.buckets.size > 2000) {
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        if (timestamps.every((ts) => now - ts >= windowMs)) {
          this.buckets.delete(bucketKey);
        }
      }
    }

    const recent = (this.buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        resetAtEpochMs: (recent[0] || now) + windowMs,
        backend: this.backend,
      };
    }

    recent.push(now);
    this.buckets.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      resetAtEpochMs: now + windowMs,
      backend: this.backend,
    };
  }
}

/**
 * Distributed Redis-compatible REST adapter (e.g., Upstash / Redis HTTP gateway)
 * using atomic INCR + PEXPIRE pipeline. Only active when RATE_LIMIT_REDIS_URL
 * and RATE_LIMIT_REDIS_TOKEN are configured.
 */
class RedisRestRateLimitStore implements RateLimitStoreAdapter {
  readonly backend = 'redis-rest' as const;

  constructor(
    private readonly redisUrl: string,
    private readonly redisToken: string,
    private readonly fallback: InMemorySlidingWindowStore,
    private readonly onFallback?: () => void,
  ) {}

  async incrementAndCheck(
    key: string,
    maxRequests: number,
    windowMs: number,
    failClosed: boolean,
  ): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const windowBucket = Math.floor(now / windowMs);
    const scopedKey = `finova:rl:${key}:${windowBucket}`;

    try {
      const response = await fetch(`${this.redisUrl.replace(/\/+$/, '')}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', scopedKey],
          ['PEXPIRE', scopedKey, String(windowMs), 'NX'],
        ]),
        signal: AbortSignal.timeout(1500),
      });

      if (!response.ok) {
        throw new Error(`Redis REST HTTP ${response.status}`);
      }

      const payload = (await response.json()) as Array<{result?: number}>;
      const count = Number(payload?.[0]?.result ?? 1);
      return {
        allowed: count <= maxRequests,
        remaining: Math.max(0, maxRequests - count),
        resetAtEpochMs: (windowBucket + 1) * windowMs,
        backend: this.backend,
      };
    } catch {
      this.onFallback?.();
      if (failClosed) {
        return {
          allowed: false,
          remaining: 0,
          resetAtEpochMs: now + windowMs,
          backend: this.backend,
        };
      }
      return this.fallback.incrementAndCheck(key, maxRequests, windowMs);
    }
  }
}

export class FinovaRateLimiter {
  private readonly memoryStore = new InMemorySlidingWindowStore();
  private lastFallbackAtMs: number | null = null;

  private resolveAdapter(): RateLimitStoreAdapter {
    const env = getServerEnv();
    if (env.rateLimitRedisUrl && env.rateLimitRedisToken) {
      return new RedisRestRateLimitStore(
        env.rateLimitRedisUrl,
        env.rateLimitRedisToken,
        this.memoryStore,
        () => {
          this.lastFallbackAtMs = Date.now();
        },
      );
    }
    return this.memoryStore;
  }

  getBackendMode(): 'redis-rest' | 'in-memory-fallback' {
    const env = getServerEnv();
    return env.hasDistributedRateLimit ? 'redis-rest' : 'in-memory-fallback';
  }

  getHealthState(): {
    backend: 'redis-rest' | 'in-memory-fallback';
    config_state: 'configured' | 'invalid_url' | 'unconfigured';
    fallback_active: boolean;
  } {
    const env = getServerEnv();
    const recentFallback =
      this.lastFallbackAtMs !== null && Date.now() - this.lastFallbackAtMs < 60_000;
    return {
      backend: this.getBackendMode(),
      config_state: env.rateLimitConfigState,
      fallback_active: !env.hasDistributedRateLimit || recentFallback,
    };
  }

  async checkOrThrow(
    identifier: string,
    policy: RateLimitPolicy,
  ): Promise<RateLimitCheckResult> {
    const adapter = this.resolveAdapter();
    const result = await adapter.incrementAndCheck(
      `${policy.routeKey}:${identifier}`,
      policy.maxRequests,
      policy.windowMs,
      Boolean(policy.failClosed),
    );
    if (!result.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        'Terlalu banyak permintaan pada endpoint ini. Silakan tunggu sebentar sebelum mencoba lagi.',
        429,
      );
    }
    return result;
  }
}

export const rateLimiter = new FinovaRateLimiter();
