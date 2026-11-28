# Security Summary

**Reviewed Files**: 34
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Role Privilege Scope | `server/auth-store.ts` | 400 | Newly registered company owners received all 28 permissions including `platform.manage`. | High | Fixed | Excluded `platform.manage` from `COMPANY_OWNER` default permissions so tenant owners cannot obtain platform-level privileges. |
| API Cache & Auth Rate Limiting | `server/app.ts` | 158–232, 481 | Protected API endpoints lacked `Cache-Control: no-store, private`, auth endpoints lacked brute-force throttling, and `/api/auth/dev-sample` had no rate limit or bucket pruning. | High | Fixed | Added `no-store, private` headers on `/api/*`, bounded sliding-window rate limiting returning HTTP 429 on `/api/auth/login`, `/api/auth/register`, and `/api/auth/dev-sample`. |
| Department Scope Filtering | `server/analytics-service.ts` | 471–476 | App-layer `scoped_department_ids` filtering applied only in sandbox mode rather than uniformly across all data origins. | High | Fixed | Enforced `scoped_department_ids` filtering uniformly in `analyticsService.getOverview` regardless of whether facts originate from sandbox or Supabase live views. |
| CSV Export Formula Neutralization | `server/analytics-service.ts` | 715–720 | CSV formula neutralization allowed payloads starting with `-1+...`, tab, or carriage return characters to pass through unquoted. | Medium | Fixed | Updated CSV escaping to check pure signed decimals strictly and prefix any formula-like values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`. |
| Financial Summation Precision | `src/features/analytics/IndustryAndIntelligencePage.tsx` | 73–74 | Industry KPI driver prep aggregated COGS and OPEX with JavaScript `Number()` addition instead of `decimal.js`. | Medium | Fixed | Switched aggregation to `sumMoney()` backed by `decimal.js`. |
| CSP & Supabase Origin Validation | `server/env.ts`, `src/lib/supabase/server.ts` | 10–30, 5–21 | Unvalidated non-URL strings in `SUPABASE_URL` could be reflected into `Content-Security-Policy` `connect-src` and falsely flag `supabase_configured: true`. | Medium | Fixed | Added strict `URL` origin validation (`http:`/`https:` only) before populating CSP headers or enabling live Supabase mode. |
| Metrics Token Verification | `server/app.ts` | 290–298 | Direct string comparison was used for `METRICS_BEARER_TOKEN`. | Low | Fixed | Replaced with fixed-length buffer `crypto.timingSafeEqual` verification alongside RBAC (`audit.read` / `platform.manage`) fallback. |
| Operational Log Redaction | `server/observability.ts` | 1–49 | Structured request/error logging required guaranteed masking of secrets and monetary values before stdout emission. | Medium | Fixed | Added recursive `redactSensitiveData()` masking tokens, passwords, keys, cookies, and financial fields before serialization. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server/ai-assistant.ts`, `server/env.ts` | `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, and `METRICS_BEARER_TOKEN` are read exclusively from server `process.env` and never bundled to browser code; missing `GEMINI_API_KEY` returns HTTP 503 safely. |
| Signed Session & Tenant Context | `server/app.ts`, `server/auth-store.ts` | Session ID and active company ID cookies are HMAC-SHA256 signed with timing-safe verification, `HttpOnly`, `SameSite`, and origin-checked on mutating requests. |
| Security Headers & CORS | `server/app.ts` | Enforces `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, conditional HTTPS `Strict-Transport-Security`, and strict `ALLOWED_CORS_ORIGINS` without wildcards. |
| Database Isolation & SoD | `supabase/migrations/0012_functions_and_triggers.sql`, `0014_rls_policies.sql`, `0015_strategic_and_outbox.sql`, `0016_analytics_and_intelligence.sql` | All tenant tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY`, `SECURITY DEFINER` helpers lock `search_path = ''`, and `approve_budget` enforces submitter vs approver separation. *(Live PostgreSQL execution pending environment provisioning.)* |
| Dependency Security | `package.json`, `bun.lock` | Verified with `bun audit` reporting zero known vulnerabilities across 401 packages. |

---

## PoC Verification

### 1. Company Registration Privilege Scope (`server/auth-store.ts:400`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Excessive Default Role Assignment |
| Impact | High |
| Affected File | `server/auth-store.ts:400` |
| Test Scenario | Register a new user + company via `POST /api/auth/register` and inspect `active_company.permissions`. |

#### How It Was Fixed
Filtered `platform.manage` out of the permissions list granted to `COMPANY_OWNER` during atomic company creation.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/auth/register` enters `server/app.ts` and validates payload via `registerSchema` | Input validated |
| 2 | `authStore.registerWithCompany` constructs `COMPANY_OWNER` membership at `server/auth-store.ts:400` | `FINOVA_PERMISSIONS.filter(p => p !== 'platform.manage')` |
| 3 | Session response returns `active_company.permissions` without `platform.manage` and `is_platform_admin: false` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Newly created company owners hold full company governance permissions without acquiring platform-wide administrative privileges.

---

### 2. Auth Brute-Force Throttling & API Response Cache Isolation (`server/app.ts:158-232`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Rate Limit & Cache Control Headers |
| Impact | High |
| Affected File | `server/app.ts:158-232` |
| Test Scenario | Send 13 consecutive `POST /api/auth/login` requests for the same email within 60 seconds and inspect response status and headers. |

#### How It Was Fixed
Added `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy` to `/api/*`, plus a bounded sliding-window rate limiter on login, registration, and demo entry routes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | First 12 invalid login requests pass rate check and fail password verification (`401`) | Attempt timestamps recorded |
| 2 | 13th request triggers `enforceAuthRateLimit` at `server/app.ts:207` | Throws `AppError('RATE_LIMITED', ..., 429)` |
| 3 | Centralized error handler emits `429` JSON envelope with `Cache-Control: no-store, private` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Repeated authentication bursts are throttled with HTTP 429 and tenant-scoped API responses cannot be stored by shared caches.

---

### 3. CSV Formula Injection Neutralization (`server/analytics-service.ts:715-720`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Formula Injection in CSV Export |
| Impact | Medium |
| Affected File | `server/analytics-service.ts:715-720` |
| Test Scenario | Export P&L CSV containing `-1+cmd|'/C calc'!A0`, `=CMD|calc`, `\t@SUM(1+1)`, and valid decimal `-150.25`. |

#### How It Was Fixed
Replaced the permissive `!/^-\d/` check with strict signed-decimal matching (`/^-?\d+(\.\d+)?$/`) and added `\t` and `\r` to the trigger prefix list.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `buildCsvReportExport` calls `escapeCsv` on text columns | Evaluates `isPureDecimal` |
| 2 | `-1+cmd...` fails `isPureDecimal` and matches `/^[=+\-@\t\r]/` | Prefixed with `'` and double-quoted |
| 3 | `-150.25` passes as a plain numeric column | **Handled Safely** |

#### Conclusion
**Fix Verified** - Spreadsheet formula payloads starting with `-`, `=`, `+`, `@`, tab, or carriage return are neutralized without corrupting legitimate negative monetary amounts.

---

### 4. Malformed `SUPABASE_URL` Rejection & CSP Protection (`server/env.ts:10-30`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Environment URL in Security Header & Readiness State |
| Impact | Medium |
| Affected File | `server/env.ts:10-30`, `src/lib/supabase/server.ts:5-21` |
| Test Scenario | Set `SUPABASE_URL=not-a-valid-url` and `REQUIRE_SUPABASE_READY=true`, then query `GET /api/health/ready`. |

#### How It Was Fixed
Added `parseValidHttpOrigin()` using the standard `URL` parser to reject non-HTTP/HTTPS strings before building CSP `connect-src` or reporting `supabase_configured: true`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `getServerEnv()` parses `process.env.SUPABASE_URL` through `parseValidHttpOrigin` | Returns `null` for malformed string |
| 2 | CSP middleware falls back to `https://*.supabase.co` without injecting untrusted tokens | CSP header stays clean |
| 3 | `/api/health/ready` detects `hasSupabaseConfig === false` under `REQUIRE_SUPABASE_READY=true` | Returns `503 NOT_READY` |

#### Conclusion
**Fix Verified** - Malformed environment strings cannot corrupt `Content-Security-Policy` headers or falsely report live Supabase readiness.
