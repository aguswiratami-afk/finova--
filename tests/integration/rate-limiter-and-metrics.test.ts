import request from 'supertest';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createApp} from '@/server/app';
import {FinovaRateLimiter} from '@/server/rate-limiter';

describe('FINOVA Distributed Rate Limiter & Observability Readiness', () => {
  afterEach(() => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    vi.restoreAllMocks();
  });

  it('defaults to in-memory-fallback when Redis env vars are absent and enforces sliding window', async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;

    const limiter = new FinovaRateLimiter();
    expect(limiter.getBackendMode()).toBe('in-memory-fallback');

    const r1 = await limiter.checkOrThrow('user-1', {routeKey: 'test_route', maxRequests: 2, windowMs: 60_000});
    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);

    const r2 = await limiter.checkOrThrow('user-1', {routeKey: 'test_route', maxRequests: 2, windowMs: 60_000});
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);

    await expect(
      limiter.checkOrThrow('user-1', {routeKey: 'test_route', maxRequests: 2, windowMs: 60_000}),
    ).rejects.toThrowError(/Terlalu banyak permintaan/);
  });

  it('uses Redis REST atomic pipeline (INCR + PEXPIRE) when configured and honors failClosed on outage', async () => {
    process.env.RATE_LIMIT_REDIS_URL = 'https://redis-mock.finova.internal';
    process.env.RATE_LIMIT_REDIS_TOKEN = 'mock-token-value';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => [{result: 1}, {result: 1}],
    } as Response);

    const limiter = new FinovaRateLimiter();
    expect(limiter.getBackendMode()).toBe('redis-rest');

    const okRes = await limiter.checkOrThrow('ip-10.0.0.1', {
      routeKey: 'login',
      maxRequests: 5,
      windowMs: 60_000,
      failClosed: true,
    });
    expect(okRes.backend).toBe('redis-rest');
    expect(okRes.allowed).toBe(true);
    expect(okRes.remaining).toBe(4);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Simulate Redis outage with failClosed: true -> must deny cleanly
    fetchSpy.mockRejectedValueOnce(new Error('Connection timeout'));
    await expect(
      limiter.checkOrThrow('ip-10.0.0.1', {
        routeKey: 'login',
        maxRequests: 5,
        windowMs: 60_000,
        failClosed: true,
      }),
    ).rejects.toThrowError(/Terlalu banyak permintaan/);
  });

  it('falls back to persistent memory store when Redis fails with failClosed: false', async () => {
    process.env.RATE_LIMIT_REDIS_URL = 'https://redis-mock.finova.internal';
    process.env.RATE_LIMIT_REDIS_TOKEN = 'mock-token-value';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    const limiter = new FinovaRateLimiter();

    const first = await limiter.checkOrThrow('ip-outage', {
      routeKey: 'export',
      maxRequests: 2,
      windowMs: 60_000,
      failClosed: false,
    });
    expect(first.allowed).toBe(true);
    expect(first.backend).toBe('in-memory-fallback');
    expect(first.remaining).toBe(1);

    const second = await limiter.checkOrThrow('ip-outage', {
      routeKey: 'export',
      maxRequests: 2,
      windowMs: 60_000,
      failClosed: false,
    });
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);

    await expect(
      limiter.checkOrThrow('ip-outage', {
        routeKey: 'export',
        maxRequests: 2,
        windowMs: 60_000,
        failClosed: false,
      }),
    ).rejects.toThrowError(/Terlalu banyak permintaan/);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('falls back explicitly and safely on invalid RATE_LIMIT_REDIS_URL without exposing URL or token', async () => {
    process.env.RATE_LIMIT_REDIS_URL = 'not-a-valid-url-secret-endpoint';
    process.env.RATE_LIMIT_REDIS_TOKEN = 'super-secret-redis-token';

    const limiter = new FinovaRateLimiter();
    expect(limiter.getBackendMode()).toBe('in-memory-fallback');
    const state = limiter.getHealthState();
    expect(state.config_state).toBe('invalid_url');
    expect(state.fallback_active).toBe(true);

    const app = createApp();
    const healthRes = await request(app).get('/api/health/ready');
    expect([200, 503]).toContain(healthRes.status);
    expect(healthRes.body.data.rate_limit_backend).toBe('in-memory-fallback');
    expect(healthRes.body.data.checks.rate_limit_config_state).toBe('invalid_url');
    expect(healthRes.body.data.checks.rate_limit_fallback_active).toBe(true);

    const serialized = JSON.stringify(healthRes.body);
    expect(serialized).not.toContain('not-a-valid-url-secret-endpoint');
    expect(serialized).not.toContain('super-secret-redis-token');
  });

  it('reports rate_limit_backend in /api/health/ready and import/export metrics counters in /api/metrics', async () => {
    process.env.METRICS_BEARER_TOKEN = 'test-metrics-secret-123';
    const app = createApp();

    const healthRes = await request(app).get('/api/health/ready');
    expect([200, 503]).toContain(healthRes.status);
    expect(healthRes.body.data.rate_limit_backend).toBe('in-memory-fallback');
    expect(healthRes.body.data.checks.rate_limit_config_state).toBe('unconfigured');

    const unauthMetrics = await request(app).get('/api/metrics');
    expect(unauthMetrics.status).toBe(401);

    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('Authorization', 'Bearer test-metrics-secret-123');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.data).toHaveProperty('rate_limit_backend');
    expect(metricsRes.body.data).toHaveProperty('import_batches_staged');
    expect(metricsRes.body.data).toHaveProperty('export_successes_count');
    expect(metricsRes.body.data).toHaveProperty('error_rate_pct');
  });
});
