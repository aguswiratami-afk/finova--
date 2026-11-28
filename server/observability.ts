import {getServerEnv, type LogLevel} from './env.ts';

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|key|authorization|cookie|credential|dsn|amount|salary|payroll|revenue|budget|actual|commitment/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ') || value.startsWith('eyJ')) {
      return '[REDACTED]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function logStructuredEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  const env = getServerEnv();
  const payload: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    service: 'finova-platform',
    env: env.nodeEnv,
    event,
    ...(redactSensitiveData(fields) as Record<string, unknown>),
  };

  const shouldLog =
    LOG_PRIORITY[level] >= LOG_PRIORITY[env.logLevel] &&
    (!env.isTest || process.env.LOG_TEST_OUTPUT === 'true');

  if (shouldLog) {
    const serialized = JSON.stringify(payload);
    if (level === 'error') {
      console.error(serialized);
    } else if (level === 'warn') {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  }

  return payload;
}

class OperationalMetricsRegistry {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private status4xx = 0;
  private status5xx = 0;
  private authFailures = 0;
  private rateLimitHits = 0;
  private importBatchesStaged = 0;
  private importFailures = 0;
  private exportSuccesses = 0;
  private exportFailures = 0;
  private totalLatencyMs = 0;

  recordRequest(statusCode: number, durationMs: number): void {
    this.totalRequests += 1;
    this.totalLatencyMs += Math.max(0, durationMs);
    if (statusCode >= 500) {
      this.status5xx += 1;
    } else if (statusCode >= 400) {
      this.status4xx += 1;
    }
    if (statusCode === 401 || statusCode === 403) {
      this.authFailures += 1;
    }
    if (statusCode === 429) {
      this.rateLimitHits += 1;
    }
  }

  recordImportOutcome(success: boolean): void {
    if (success) {
      this.importBatchesStaged += 1;
    } else {
      this.importFailures += 1;
    }
  }

  recordExportOutcome(success: boolean): void {
    if (success) {
      this.exportSuccesses += 1;
    } else {
      this.exportFailures += 1;
    }
  }

  getSnapshot() {
    const avgLatencyMs =
      this.totalRequests > 0 ? Number((this.totalLatencyMs / this.totalRequests).toFixed(2)) : 0;
    const errorRatePct =
      this.totalRequests > 0 ? Number(((this.status5xx / this.totalRequests) * 100).toFixed(2)) : 0;
    return {
      started_at: new Date(this.startedAtMs).toISOString(),
      uptime_seconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      total_requests: this.totalRequests,
      status_4xx_count: this.status4xx,
      status_5xx_count: this.status5xx,
      error_rate_pct: errorRatePct,
      auth_failures_count: this.authFailures,
      rate_limit_hits_count: this.rateLimitHits,
      import_batches_staged: this.importBatchesStaged,
      import_failures_count: this.importFailures,
      export_successes_count: this.exportSuccesses,
      export_failures_count: this.exportFailures,
      avg_latency_ms: avgLatencyMs,
    };
  }
}

export const opsMetrics = new OperationalMetricsRegistry();
