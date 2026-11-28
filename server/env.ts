import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

function parseValidHttpOrigin(rawUrl: string | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function getServerEnv() {
  const port = Number(process.env.PORT || 3000);
  const nodeEnv = process.env.NODE_ENV || 'development';
  const sessionSecret = process.env.SESSION_SECRET?.trim() || ephemeralSessionSecret;
  const supabaseUrl = parseValidHttpOrigin(process.env.SUPABASE_URL);
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY?.trim() || null;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
  const appUrl = parseValidHttpOrigin(process.env.APP_URL);
  const allowedCorsOrigins = (process.env.ALLOWED_CORS_ORIGINS || '')
    .split(',')
    .map((origin) => parseValidHttpOrigin(origin))
    .filter((origin): origin is string => Boolean(origin));
  const requireSupabaseReady = process.env.REQUIRE_SUPABASE_READY === 'true';
  const rawLogLevel = (process.env.LOG_LEVEL?.trim() || 'info').toLowerCase();
  const logLevel: LogLevel =
    rawLogLevel === 'debug' || rawLogLevel === 'warn' || rawLogLevel === 'error'
      ? rawLogLevel
      : 'info';
  const metricsBearerToken = process.env.METRICS_BEARER_TOKEN?.trim() || null;
  const rawRateLimitRedisUrl = process.env.RATE_LIMIT_REDIS_URL?.trim() || '';
  const rateLimitRedisUrl = parseValidHttpOrigin(rawRateLimitRedisUrl);
  const rateLimitRedisToken = process.env.RATE_LIMIT_REDIS_TOKEN?.trim() || null;
  const rateLimitRedisUrlInvalid = Boolean(rawRateLimitRedisUrl) && !rateLimitRedisUrl;
  const rateLimitConfigState: 'configured' | 'invalid_url' | 'unconfigured' =
    rateLimitRedisUrl && rateLimitRedisToken
      ? 'configured'
      : rateLimitRedisUrlInvalid
        ? 'invalid_url'
        : 'unconfigured';
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const serviceVersion = process.env.npm_package_version || '0.1.0';
  const rawFrameAncestors = process.env.CSP_FRAME_ANCESTORS?.trim();
  const cspFrameAncestors =
    !rawFrameAncestors || rawFrameAncestors === 'self' || rawFrameAncestors === "'self'"
      ? "'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com"
      : rawFrameAncestors;

  return {
    port,
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test' || Boolean(process.env.VITEST),
    sessionSecret,
    hasExplicitSessionSecret: Boolean(process.env.SESSION_SECRET?.trim()),
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    hasSupabaseConfig: Boolean(supabaseUrl && supabaseAnonKey),
    appUrl,
    allowedCorsOrigins,
    requireSupabaseReady,
    logLevel,
    metricsBearerToken,
    rateLimitRedisUrl,
    rateLimitRedisToken,
    rateLimitRedisUrlInvalid,
    rateLimitConfigState,
    hasDistributedRateLimit: Boolean(rateLimitRedisUrl && rateLimitRedisToken),
    geminiConfigured,
    serviceVersion,
    cspFrameAncestors,
  };
}
