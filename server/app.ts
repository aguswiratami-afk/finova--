import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import express, {type NextFunction, type Request, type Response} from 'express';
import {assertPermission} from '../src/lib/authorization/permissions.ts';
import {AppError, toErrorEnvelope} from '../src/lib/errors/app-error.ts';
import {
  loginSchema,
  profileUpdateSchema,
  registerSchema,
  switchCompanySchema,
} from '../src/lib/validation/auth.ts';
import {
  aiAssistantQuerySchema,
  createActionPlanSchema,
  updateActionStatusSchema,
  whatIfRequestSchema,
} from '../src/lib/validation/analytics.ts';
import type {DashboardPersona} from '../src/types/analytics.ts';
import type {AuthSessionPayload, WorkspaceSummaryPayload} from '../src/types/domain.ts';
import {getAiLogsForCompany, queryFinancialAiAssistant} from './ai-assistant.ts';
import {analyticsService} from './analytics-service.ts';
import {authStore} from './auth-store.ts';
import {getServerEnv} from './env.ts';
import {logStructuredEvent, opsMetrics} from './observability.ts';
import {createOperationsRouter} from './operations-routes.ts';
import {rateLimiter} from './rate-limiter.ts';

export const SESSION_COOKIE_NAME = 'finova_session';
export const COMPANY_COOKIE_NAME = 'finova_company_id';

interface RequestContext {
  requestId: string;
  correlationId: string;
  isHttps: boolean;
}

declare global {
  namespace Express {
    interface Request {
      finovaCtx?: RequestContext;
    }
  }
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string' && forwardedProto.split(',')[0]?.trim() === 'https') {
    return true;
  }
  return req.secure;
}

function appendSignedCookie(res: Response, name: string, value: string, isHttps: boolean, maxAgeSeconds = 43200): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];

  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  const existing = res.getHeader('Set-Cookie');
  const next = Array.isArray(existing)
    ? [...existing.map(String), parts.join('; ')]
    : existing
      ? [String(existing), parts.join('; ')]
      : [parts.join('; ')];

  res.setHeader('Set-Cookie', next);
}

function clearAuthCookies(res: Response, isHttps: boolean): void {
  appendSignedCookie(res, SESSION_COOKIE_NAME, '', isHttps, 0);
  appendSignedCookie(res, COMPANY_COOKIE_NAME, '', isHttps, 0);
}

function verifyOriginCsrf(req: Request): void {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return;
  }

  const origin = req.headers.origin;
  if (!origin) {
    return;
  }

  const expectedHost = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (!expectedHost) {
    return;
  }

  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host !== expectedHost.split(',')[0]?.trim()) {
      throw new AppError('FORBIDDEN', 'Permintaan lintas origin tidak diizinkan.', 403);
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError('FORBIDDEN', 'Header Origin tidak valid.', 403);
  }
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use('/api/ops/actuals/import/stage', express.json({limit: '8mb'}));
  app.use(express.json({limit: '1mb'}));
  app.use(cookieParser());

  // Global baseline browser & transport security headers (iFrame-compatible)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const env = getServerEnv();
    const isHttps = isHttpsRequest(req);
    const supabaseConnectSrc = env.supabaseUrl ? ` ${env.supabaseUrl}` : ' https://*.supabase.co';
    const csp = [
      "default-src 'self'",
      env.isProduction
        ? "script-src 'self'"
        : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob:",
      `connect-src 'self'${supabaseConnectSrc} wss://*.supabase.co`,
      "object-src 'none'",
      "base-uri 'self'",
      `frame-ancestors ${env.cspFrameAncestors}`,
    ].join('; ');

    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Strict CORS allowlist (never wildcard '*')
    const origin = req.headers.origin;
    if (origin && env.allowedCorsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, X-Correlation-Id');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  // Attach request & correlation IDs + validate CSRF origin + record safe structured telemetry
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const startedAt = Date.now();
    const requestId =
      (req.headers['x-request-id'] as string | undefined)?.trim() || crypto.randomUUID();
    const correlationId =
      (req.headers['x-correlation-id'] as string | undefined)?.trim() || requestId;

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Correlation-Id', correlationId);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    req.finovaCtx = {
      requestId,
      correlationId,
      isHttps: isHttpsRequest(req),
    };

    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      opsMetrics.recordRequest(res.statusCode, durationMs);
      logStructuredEvent(
        res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        'http.api.request',
        {
          request_id: requestId,
          correlation_id: correlationId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          duration_ms: durationMs,
        },
      );
    });

    try {
      verifyOriginCsrf(req);
      next();
    } catch (err) {
      next(err);
    }
  });

  // Distributed-ready rate limiter (Redis REST when configured, in-memory fallback otherwise)
  const enforceAuthRateLimit = async (
    req: Request,
    keySuffix: string,
    maxRequests = 12,
    windowMs = 60_000,
    failClosed = true,
  ) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    await rateLimiter.checkOrThrow(`${ip}:${keySuffix}`, {
      routeKey: 'auth',
      maxRequests,
      windowMs,
      failClosed,
    });
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    const env = getServerEnv();
    const metrics = opsMetrics.getSnapshot();
    const rlHealth = rateLimiter.getHealthState();
    res.json({
      ok: true,
      data: {
        status: 'UP',
        service: 'finova-platform',
        version: env.serviceVersion,
        phase: '15-verified',
        auth_mode: env.hasSupabaseConfig ? 'supabase' : 'sandbox',
        rate_limit_backend: rlHealth.backend,
        rate_limit_config_state: rlHealth.config_state,
        uptime_seconds: metrics.uptime_seconds,
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.get('/api/health/live', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      data: {
        status: 'LIVE',
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.get('/api/health/ready', (_req: Request, res: Response) => {
    const env = getServerEnv();
    const rlHealth = rateLimiter.getHealthState();
    const checks = {
      supabase_configured: env.hasSupabaseConfig,
      session_secret_explicit: env.hasExplicitSessionSecret,
      gemini_configured: env.geminiConfigured,
      distributed_rate_limit_configured: env.hasDistributedRateLimit,
      rate_limit_config_state: rlHealth.config_state,
      rate_limit_fallback_active: rlHealth.fallback_active,
    };

    if (env.requireSupabaseReady && !env.hasSupabaseConfig) {
      res.status(503).json({
        ok: false,
        error: {
          code: 'NOT_READY',
          message: 'Supabase production configuration is required before serving traffic.',
        },
        data: {
          status: 'NOT_READY',
          mode: 'sandbox',
          rate_limit_backend: rlHealth.backend,
          checks,
        },
      });
      return;
    }

    res.json({
      ok: true,
      data: {
        status: 'READY',
        mode: env.hasSupabaseConfig ? 'supabase' : 'sandbox',
        rate_limit_backend: rlHealth.backend,
        checks,
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.get('/api/metrics', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const env = getServerEnv();
      const authHeader = req.headers.authorization || '';
      let bearerMatches = false;
      if (env.metricsBearerToken) {
        const expectedBuf = Buffer.from(`Bearer ${env.metricsBearerToken}`, 'utf8');
        const actualBuf = Buffer.from(authHeader, 'utf8');
        bearerMatches =
          expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
      }

      if (!bearerMatches) {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        if (!resolved.user.is_platform_admin) {
          assertPermission(activeCompany.permissions, 'audit.read');
        }
      }

      res.json({
        ok: true,
        data: {
          ...opsMetrics.getSnapshot(),
          auth_mode: env.hasSupabaseConfig ? 'supabase' : 'sandbox',
          rate_limit_backend: rateLimiter.getBackendMode(),
          gemini_configured: env.geminiConfigured,
        },
        meta: {request_id: ctx.requestId},
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = req.finovaCtx!;
      const env = getServerEnv();
      const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const rawCompany = req.cookies?.[COMPANY_COOKIE_NAME] as string | undefined;

      const resolved = await authStore.resolveSession(rawSession, rawCompany);

      if (!resolved) {
        const payload: AuthSessionPayload = {
          authenticated: false,
          auth_mode: env.hasSupabaseConfig ? 'supabase' : 'sandbox',
          dev_sample_enabled: !env.hasSupabaseConfig,
          user: null,
          active_company: null,
          memberships: [],
          request_id: ctx.requestId,
        };
        res.json({ok: true, data: payload, meta: {request_id: ctx.requestId}});
        return;
      }

      if (resolved.companyCookieInvalid && resolved.activeCompany) {
        clearAuthCookies(res, ctx.isHttps);
        res.status(403).json(
          toErrorEnvelope(
            new AppError('TENANT_ACCESS_DENIED', 'Konteks perusahaan tidak valid atau telah dicabut.', 403),
            ctx.requestId,
            ctx.correlationId,
          ).body,
        );
        return;
      }

      const payload: AuthSessionPayload = {
        authenticated: true,
        auth_mode: resolved.authMode,
        dev_sample_enabled: !env.hasSupabaseConfig,
        user: resolved.user,
        active_company: resolved.activeCompany,
        memberships: resolved.memberships,
        request_id: ctx.requestId,
      };
      res.json({ok: true, data: payload, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Data login tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      await enforceAuthRateLimit(req, `login:${parsed.data.email.trim().toLowerCase()}`);

      const result = await authStore.login(parsed.data.email, parsed.data.password);
      appendSignedCookie(res, SESSION_COOKIE_NAME, result.sessionToken, ctx.isHttps);
      if (result.companyToken) {
        appendSignedCookie(res, COMPANY_COOKIE_NAME, result.companyToken, ctx.isHttps);
      }

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: result.user.id,
        company_id: result.activeCompany?.company_id || null,
        action: 'auth.login',
        outcome: 'SUCCESS',
        detail: `User signed in via ${result.authMode}`,
      });

      const env = getServerEnv();
      const payload: AuthSessionPayload = {
        authenticated: true,
        auth_mode: result.authMode,
        dev_sample_enabled: !env.hasSupabaseConfig,
        user: result.user,
        active_company: result.activeCompany,
        memberships: result.memberships,
        request_id: ctx.requestId,
      };

      res.json({ok: true, data: payload, meta: {request_id: ctx.requestId}});
    } catch (err) {
      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: null,
        company_id: null,
        action: 'auth.login',
        outcome: 'DENIED',
        detail: err instanceof Error ? err.message : 'Login failed',
      });
      next(err);
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Data pendaftaran tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      await enforceAuthRateLimit(req, 'register', 10, 60_000);

      const result = await authStore.registerWithCompany(parsed.data);
      appendSignedCookie(res, SESSION_COOKIE_NAME, result.sessionToken, ctx.isHttps);
      appendSignedCookie(res, COMPANY_COOKIE_NAME, result.companyToken, ctx.isHttps);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: result.user.id,
        company_id: result.activeCompany.company_id,
        action: 'company.bootstrap_register',
        outcome: 'SUCCESS',
        detail: `Created company ${result.activeCompany.company_code} with owner`,
      });

      const env = getServerEnv();
      const payload: AuthSessionPayload = {
        authenticated: true,
        auth_mode: result.authMode,
        dev_sample_enabled: !env.hasSupabaseConfig,
        user: result.user,
        active_company: result.activeCompany,
        memberships: result.memberships,
        request_id: ctx.requestId,
      };

      res.status(201).json({ok: true, data: payload, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/dev-sample', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      await enforceAuthRateLimit(req, 'dev-sample', 20, 60_000, false);
      const requestedCompanyId =
        typeof req.body?.company_id === 'string' && req.body.company_id.trim()
          ? req.body.company_id.trim()
          : undefined;
      const result = authStore.loginDevSample(requestedCompanyId);
      appendSignedCookie(res, SESSION_COOKIE_NAME, result.sessionToken, ctx.isHttps);
      appendSignedCookie(res, COMPANY_COOKIE_NAME, result.companyToken, ctx.isHttps);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: result.user.id,
        company_id: result.activeCompany.company_id,
        action: 'auth.dev_sample_login',
        outcome: 'SUCCESS',
        detail: 'Loaded non-production development sample session',
      });

      const payload: AuthSessionPayload = {
        authenticated: true,
        auth_mode: 'sandbox',
        dev_sample_enabled: true,
        user: result.user,
        active_company: result.activeCompany,
        memberships: result.memberships,
        request_id: ctx.requestId,
      };

      res.json({ok: true, data: payload, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const ctx = req.finovaCtx!;
    const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    authStore.logout(rawSession);
    clearAuthCookies(res, ctx.isHttps);
    res.json({ok: true, data: {logged_out: true}, meta: {request_id: ctx.requestId}});
  });

  app.post('/api/auth/company', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const resolved = await authStore.resolveSession(rawSession, undefined);
      if (!resolved) {
        throw new AppError('UNAUTHORIZED', 'Autentikasi diperlukan untuk memilih perusahaan.', 401);
      }

      const parsed = switchCompanySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Format company_id tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const switched = await authStore.switchActiveCompany(resolved.sid, parsed.data.company_id);
      appendSignedCookie(res, COMPANY_COOKIE_NAME, switched.companyToken, ctx.isHttps);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: switched.activeCompany.company_id,
        action: 'company.context_switch',
        outcome: 'SUCCESS',
        detail: `Switched active company to ${switched.activeCompany.company_code}`,
      });

      res.json({
        ok: true,
        data: {active_company: switched.activeCompany},
        meta: {request_id: ctx.requestId},
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/auth/profile', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const resolved = await authStore.resolveSession(rawSession, undefined);
      if (!resolved) {
        throw new AppError('UNAUTHORIZED', 'Autentikasi diperlukan untuk memperbarui profil.', 401);
      }

      const parsed = profileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Data profil tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const updatedUser = await authStore.updateProfile(resolved.sid, parsed.data);
      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: resolved.activeCompany?.company_id || null,
        action: 'profile.update',
        outcome: 'SUCCESS',
        detail: 'Updated user preferences/profile',
      });

      res.json({
        ok: true,
        data: {user: updatedUser},
        meta: {request_id: ctx.requestId},
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/protected/workspace-summary', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const rawCompany = req.cookies?.[COMPANY_COOKIE_NAME] as string | undefined;

      const resolved = await authStore.resolveSession(rawSession, rawCompany);
      if (!resolved) {
        throw new AppError('UNAUTHORIZED', 'Autentikasi diperlukan untuk mengakses workspace.', 401);
      }

      if (resolved.companyCookieInvalid || !resolved.activeCompany) {
        throw new AppError(
          'TENANT_ACCESS_DENIED',
          'Akses lintas perusahaan ditolak atau konteks perusahaan belum dipilih.',
          403,
        );
      }

      assertPermission(resolved.activeCompany.permissions, 'company.read');

      const summary: WorkspaceSummaryPayload = {
        company: {
          id: resolved.activeCompany.company_id,
          company_code: resolved.activeCompany.company_code,
          company_name: resolved.activeCompany.company_name,
          legal_name: resolved.activeCompany.legal_name,
          base_currency: resolved.activeCompany.base_currency,
          default_locale: resolved.activeCompany.default_locale,
          fiscal_start_month: resolved.activeCompany.fiscal_start_month,
        },
        policy: resolved.activeCompany.policy,
        active_roles: resolved.activeCompany.roles,
        effective_permissions: resolved.activeCompany.permissions,
        fiscal_year_label: `FY${new Date().getFullYear()}`,
        auth_mode: resolved.authMode,
      };

      res.json({ok: true, data: summary, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  // Helper to resolve authenticated tenant-scoped context for Tahap 9 Analytics endpoints
  const resolveTenantContext = async (req: Request) => {
    const rawSession = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const rawCompany = req.cookies?.[COMPANY_COOKIE_NAME] as string | undefined;

    const resolved = await authStore.resolveSession(rawSession, rawCompany);
    if (!resolved) {
      throw new AppError('UNAUTHORIZED', 'Autentikasi diperlukan untuk mengakses modul analitik.', 401);
    }
    if (resolved.companyCookieInvalid || !resolved.activeCompany) {
      throw new AppError(
        'TENANT_ACCESS_DENIED',
        'Akses lintas perusahaan ditolak atau konteks perusahaan belum dipilih.',
        403,
      );
    }
    return resolved;
  };

  app.get('/api/analytics/overview', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');
      assertPermission(activeCompany.permissions, 'report.read');

      const personaParam = String(req.query.persona || 'EXECUTIVE');
      const persona: DashboardPersona =
        personaParam === 'CFO' || personaParam === 'DEPARTMENT_HEAD' ? personaParam : 'EXECUTIVE';
      const fiscalPeriod = req.query.fiscal_period ? String(req.query.fiscal_period) : 'ALL';
      const departmentId = req.query.department_id ? String(req.query.department_id) : 'ALL';

      const overview = await analyticsService.getOverview(
        activeCompany,
        resolved.user.preferred_locale || activeCompany.default_locale,
        {
          persona,
          fiscalPeriod,
          departmentId,
          supabaseAccessToken: resolved.supabaseAccessToken,
        },
      );

      res.json({
        ok: true,
        data: overview,
        meta: {request_id: ctx.requestId, correlation_id: ctx.correlationId},
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/analytics/what-if', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'forecast.read');

      const parsed = whatIfRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Parameter simulasi What-If tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const comparison = await analyticsService.simulateWhatIf(activeCompany, parsed.data);
      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'analytics.what_if.simulate',
        outcome: 'SUCCESS',
        detail: `Simulated What-If scenario for ${activeCompany.company_code}`,
      });

      res.json({ok: true, data: comparison, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/analytics/actions', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'intelligence.manage');

      const parsed = createActionPlanSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Data rencana tindakan tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const created = analyticsService.createActionPlan(
        activeCompany.company_id,
        activeCompany.base_currency,
        parsed.data,
      );

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'analytics.action_plan.create',
        outcome: 'SUCCESS',
        detail: `Created action plan ${created.id}`,
      });

      res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/analytics/actions/:id', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'intelligence.manage');

      const parsed = updateActionStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Pembaruan status rencana tindakan tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const actionId = String(req.params.id || '');
      const updated = analyticsService.updateActionPlanStatus(
        activeCompany.company_id,
        actionId,
        parsed.data.status,
        parsed.data.realized_financial_impact,
      );

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'analytics.action_plan.update_status',
        outcome: 'SUCCESS',
        detail: `Updated action plan ${updated.id} -> ${updated.status}`,
      });

      res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/analytics/export', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'report.export');

      const fiscalPeriod = req.query.fiscal_period ? String(req.query.fiscal_period) : 'ALL';
      const departmentId = req.query.department_id ? String(req.query.department_id) : 'ALL';

      const overview = await analyticsService.getOverview(
        activeCompany,
        resolved.user.preferred_locale || activeCompany.default_locale,
        {
          persona: 'CFO',
          fiscalPeriod,
          departmentId,
          supabaseAccessToken: resolved.supabaseAccessToken,
        },
      );

      const csv = analyticsService.buildCsvReportExport(overview);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'report.export_csv',
        outcome: 'SUCCESS',
        detail: `Exported management report CSV (${fiscalPeriod}, ${departmentId})`,
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="finova-${activeCompany.company_code.toLowerCase()}-management-report.csv"`,
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/analytics/ai-assistant', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'intelligence.read');

      await rateLimiter.checkOrThrow(`${resolved.user.id}:${activeCompany.company_id}`, {
        routeKey: 'ai_assistant',
        maxRequests: 20,
        windowMs: 60_000,
      });

      const parsed = aiAssistantQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Pertanyaan AI Assistant tidak valid.',
          400,
          parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }

      const overview = await analyticsService.getOverview(activeCompany, parsed.data.locale, {
        persona: 'CFO',
        fiscalPeriod: parsed.data.fiscal_period || 'ALL',
        departmentId: parsed.data.department_id || 'ALL',
        supabaseAccessToken: resolved.supabaseAccessToken,
      });

      const aiResponse = await queryFinancialAiAssistant({
        companyId: activeCompany.company_id,
        actorUserId: resolved.user.id,
        question: parsed.data.question,
        locale: parsed.data.locale,
        overview,
      });

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'intelligence.ai_assistant.query',
        outcome: 'SUCCESS',
        detail: `AI assistant answered (${aiResponse.confidence})`,
      });

      res.json({ok: true, data: aiResponse, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/analytics/ai-logs', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'intelligence.read');

      const logs = getAiLogsForCompany(activeCompany.company_id);
      res.json({ok: true, data: logs, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  // Operational modules, consolidation, formula evaluation, and XLSX/PDF export router
  app.use('/api', createOperationsRouter(resolveTenantContext));

  // Unknown API route fallback
  app.use('/api', (req: Request, res: Response) => {
    const ctx = req.finovaCtx || {
      requestId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      isHttps: false,
    };
    res.status(404).json(
      toErrorEnvelope(
        new AppError('NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`, 404),
        ctx.requestId,
        ctx.correlationId,
      ).body,
    );
  });

  // Centralized safe error handler
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const ctx = req.finovaCtx || {
      requestId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      isHttps: false,
    };
    const {statusCode, body} = toErrorEnvelope(err, ctx.requestId, ctx.correlationId);
    res.status(statusCode).json(body);
  });

  return app;
}
