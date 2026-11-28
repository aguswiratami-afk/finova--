import request from 'supertest';
import {afterEach, describe, expect, it} from 'vitest';
import {createApp} from '@/server/app';
import {redactSensitiveData} from '@/server/observability';

describe('FINOVA Tahap 11 DevOps, Security Headers, Probes & Observability Suite', () => {
  const originalEnv = {...process.env};

  afterEach(() => {
    process.env = {...originalEnv};
  });

  it('exposes /api/health, /api/health/live, and /api/health/ready with CSP & security headers', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    const app = createApp();

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.data.status).toBe('UP');
    expect(health.headers['content-security-policy']).toContain("default-src 'self'");
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['permissions-policy']).toContain('camera=()');
    expect(health.headers['x-powered-by']).toBeUndefined();

    const live = await request(app).get('/api/health/live');
    expect(live.status).toBe(200);
    expect(live.body.data.status).toBe('LIVE');

    const ready = await request(app).get('/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.data.status).toBe('READY');
    expect(ready.body.data.mode).toBe('sandbox');
  });

  it('returns 503 NOT_READY on /api/health/ready when REQUIRE_SUPABASE_READY=true without valid Supabase URL', async () => {
    process.env.REQUIRE_SUPABASE_READY = 'true';
    process.env.SUPABASE_URL = 'not-a-valid-url';
    process.env.SUPABASE_ANON_KEY = 'anon-key';

    const app = createApp();
    const ready = await request(app).get('/api/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.body.ok).toBe(false);
    expect(ready.body.error.code).toBe('NOT_READY');
    expect(ready.body.data.checks.supabase_configured).toBe(false);
    expect(ready.headers['content-security-policy']).not.toContain('not-a-valid-url');
    expect(ready.headers['content-security-policy']).toContain('https://*.supabase.co');
  });

  it('enforces strict CORS allowlist (never wildcard) and protects /api/metrics', async () => {
    process.env.ALLOWED_CORS_ORIGINS = 'https://app.finova-example.com';
    process.env.METRICS_BEARER_TOKEN = 'ops-metrics-test-token-123';

    const app = createApp();

    const allowedCors = await request(app)
      .get('/api/health/live')
      .set('Origin', 'https://app.finova-example.com');
    expect(allowedCors.headers['access-control-allow-origin']).toBe('https://app.finova-example.com');
    expect(allowedCors.headers['access-control-allow-credentials']).toBe('true');

    const blockedCors = await request(app)
      .get('/api/health/live')
      .set('Origin', 'https://evil.example.net');
    expect(blockedCors.headers['access-control-allow-origin']).toBeUndefined();

    const unauthMetrics = await request(app).get('/api/metrics');
    expect(unauthMetrics.status).toBe(401);

    const authMetrics = await request(app)
      .get('/api/metrics')
      .set('Authorization', 'Bearer ops-metrics-test-token-123');
    expect(authMetrics.status).toBe(200);
    expect(authMetrics.body.data.total_requests).toBeGreaterThanOrEqual(1);
  });

  it('redacts secrets, tokens, and sensitive financial keys from operational log payloads', () => {
    const sanitized = redactSensitiveData({
      request_id: 'req-123',
      password: 'SecretPassword!',
      supabaseServiceRoleKey: 'sb_secret_xyz',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload',
      amount_base: '950000000',
      nested: {
        gemini_api_key: 'AIzaSyFakeKey',
        safe_code: 'COMP-DEMO-01',
      },
    }) as Record<string, unknown>;

    expect(sanitized.request_id).toBe('req-123');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.supabaseServiceRoleKey).toBe('[REDACTED]');
    expect(sanitized.authorization).toBe('[REDACTED]');
    expect(sanitized.amount_base).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).gemini_api_key).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).safe_code).toBe('COMP-DEMO-01');
  });
});
