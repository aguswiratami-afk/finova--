import crypto from 'node:crypto';
import {AppError} from '../src/lib/errors/app-error.ts';
import {FINOVA_PERMISSIONS} from '../src/lib/authorization/permissions.ts';
import {createUserScopedSupabaseClient, isSupabaseServerConfigured} from '../src/lib/supabase/server.ts';
import type {
  CompanyMembershipSummary,
  CompanyPolicySummary,
  LocaleCode,
  TableDensity,
  ThemeMode,
  UserProfile,
} from '../src/types/domain.ts';
import type {CompanyInvitationRecord} from '../src/types/operations.ts';
import {getServerEnv} from './env.ts';
import {redactSensitiveData} from './observability.ts';

interface StoredUserRecord {
  profile: UserProfile;
  passwordSalt: string;
  passwordHash: string;
}

interface StoredCompanyRecord {
  id: string;
  company_code: string;
  company_name: string;
  legal_name: string | null;
  base_currency: string;
  reporting_currency: string;
  default_locale: LocaleCode;
  fiscal_start_month: number;
  brand_color_tag: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  policy: CompanyPolicySummary;
}

interface StoredMembershipRecord {
  member_id: string;
  company_id: string;
  user_id: string;
  membership_status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  roles: Array<{role_code: string; role_name: string}>;
  permissions: string[];
}

interface StoredSessionRecord {
  sid: string;
  userId: string;
  authMode: 'supabase' | 'sandbox';
  supabaseAccessToken?: string;
  createdAt: number;
  expiresAt: number;
}

export interface ServerAuditEntry {
  id: string;
  timestamp: string;
  request_id: string;
  correlation_id: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  company_id: string | null;
  action: string;
  resource_type?: string;
  resource_id?: string | null;
  source_ip?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  detail: string;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

// Well-known non-production sample identifiers matching 0003_development_sample.sql
export const DEV_SAMPLE_IDS = {
  USER_ID: '11111111-1111-4111-8111-111111111101',
  COMP_1_ID: '22222222-2222-4222-8222-222222222201',
  COMP_2_ID: '22222222-2222-4222-8222-222222222202',
  COMP_ISOLATED_ID: '22222222-2222-4222-8222-222222222299',
};

function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): {
  salt: string;
  hash: string;
} {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return {salt, hash: derived};
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function signTokenPayload(payload: string): string {
  const {sessionSecret} = getServerEnv();
  const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx <= 0) {
    return null;
  }
  const payload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const {sessionSecret} = getServerEnv();
  const expectedSig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return payload;
}

function defaultPolicy(companyId: string): CompanyPolicySummary {
  return {
    company_id: companyId,
    overbudget_policy: 'SOFT_WARNING_WITH_REASON',
    overbudget_warning_threshold_pct: '85.0000',
    variance_explanation_threshold_pct: '5.0000',
    variance_explanation_threshold_amt: '25000000.0000',
    include_pr_in_commitment: false,
    enable_branch_accounting: true,
    allow_unbudgeted_commitment: false,
    payroll_detail_restricted: true,
    require_mfa_for_approvers: false,
    rounding_method: 'HALF_UP',
    display_currency_decimals: 0,
  };
}

class FinovaAuthStore {
  private users = new Map<string, StoredUserRecord>();
  private emailToUserId = new Map<string, string>();
  private companies = new Map<string, StoredCompanyRecord>();
  private memberships: StoredMembershipRecord[] = [];
  private sessions = new Map<string, StoredSessionRecord>();
  private invitations: CompanyInvitationRecord[] = [];
  private auditEvents: ServerAuditEntry[] = [];

  constructor() {
    this.seedNonProductionSampleStructure();
  }

  private seedNonProductionSampleStructure(): void {
    const comp1: StoredCompanyRecord = {
      id: DEV_SAMPLE_IDS.COMP_1_ID,
      company_code: 'COMP-DEMO-01',
      company_name: 'PT Nusantara Karya Finansia (DEMO)',
      legal_name: 'PT Nusantara Karya Finansia Tbk',
      base_currency: 'IDR',
      reporting_currency: 'IDR',
      default_locale: 'id',
      fiscal_start_month: 1,
      brand_color_tag: '#0F2942',
      status: 'ACTIVE',
      policy: defaultPolicy(DEV_SAMPLE_IDS.COMP_1_ID),
    };

    const comp2: StoredCompanyRecord = {
      id: DEV_SAMPLE_IDS.COMP_2_ID,
      company_code: 'COMP-DEMO-02',
      company_name: 'PT Nusantara Retailindo (DEMO)',
      legal_name: 'PT Nusantara Retailindo',
      base_currency: 'IDR',
      reporting_currency: 'IDR',
      default_locale: 'id',
      fiscal_start_month: 1,
      brand_color_tag: '#1E3A5F',
      status: 'ACTIVE',
      policy: {
        ...defaultPolicy(DEV_SAMPLE_IDS.COMP_2_ID),
        overbudget_policy: 'HARD_BLOCK',
        rounding_method: 'HALF_EVEN',
      },
    };

    // Isolated third tenant: never assigned to demo user — used for cross-tenant enforcement tests
    const compIsolated: StoredCompanyRecord = {
      id: DEV_SAMPLE_IDS.COMP_ISOLATED_ID,
      company_code: 'COMP-ISO-03',
      company_name: 'PT Delta Logistik Eksternal (ISOLATED)',
      legal_name: 'PT Delta Logistik Eksternal',
      base_currency: 'USD',
      reporting_currency: 'USD',
      default_locale: 'en',
      fiscal_start_month: 1,
      brand_color_tag: '#334155',
      status: 'ACTIVE',
      policy: defaultPolicy(DEV_SAMPLE_IDS.COMP_ISOLATED_ID),
    };

    this.companies.set(comp1.id, comp1);
    this.companies.set(comp2.id, comp2);
    this.companies.set(compIsolated.id, compIsolated);

    // Note: sample profile has NO password hash (only accessible via dev-only explicit endpoint in non-prod)
    const sampleUser: UserProfile = {
      id: DEV_SAMPLE_IDS.USER_ID,
      email: 'controller.demo@finova.local',
      full_name: 'Nadia Kusuma (Controller Demo)',
      preferred_locale: 'id',
      preferred_theme: 'light',
      table_density: 'compact',
      last_active_company_id: comp1.id,
      is_platform_admin: false,
      is_active: true,
    };

    this.users.set(sampleUser.id, {
      profile: sampleUser,
      passwordSalt: '',
      passwordHash: '',
    });

    this.memberships.push(
      {
        member_id: '33333333-3333-4333-8333-333333333301',
        company_id: comp1.id,
        user_id: sampleUser.id,
        membership_status: 'ACTIVE',
        roles: [{role_code: 'CFO', role_name: 'Chief Financial Officer'}],
        permissions: FINOVA_PERMISSIONS.filter((perm) => perm !== 'platform.manage'),
      },
      {
        member_id: '33333333-3333-4333-8333-333333333302',
        company_id: comp2.id,
        user_id: sampleUser.id,
        membership_status: 'ACTIVE',
        roles: [{role_code: 'READ_ONLY', role_name: 'Read Only Viewer'}],
        permissions: [
          'company.read',
          'budget.read',
          'actual.read',
          'commitment.read',
          'forecast.read',
          'report.read',
          'intelligence.read',
        ],
      },
    );
  }

  recordAudit(entry: Omit<ServerAuditEntry, 'id' | 'timestamp'>): void {
    const safe = redactSensitiveData(entry) as Omit<ServerAuditEntry, 'id' | 'timestamp'>;
    this.auditEvents.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...safe,
    });
    if (this.auditEvents.length > 2000) {
      this.auditEvents.length = 2000;
    }
  }

  getAuditEventsForCompany(
    companyId: string,
    filters?: {
      actor?: string;
      action?: string;
      resource_type?: string;
      from?: string;
      to?: string;
    },
  ): ServerAuditEntry[] {
    return this.auditEvents.filter((ev) => {
      if (ev.company_id !== companyId) return false;
      if (
        filters?.actor &&
        !(ev.actor_email || ev.actor_user_id || '')
          .toLowerCase()
          .includes(filters.actor.toLowerCase())
      ) {
        return false;
      }
      if (filters?.action && !ev.action.toLowerCase().includes(filters.action.toLowerCase())) {
        return false;
      }
      if (
        filters?.resource_type &&
        (ev.resource_type || '').toLowerCase() !== filters.resource_type.toLowerCase()
      ) {
        return false;
      }
      if (filters?.from && ev.timestamp < filters.from) return false;
      if (filters?.to && ev.timestamp > `${filters.to}T23:59:59.999Z`) return false;
      return true;
    });
  }

  getRecentAuditCount(): number {
    return this.auditEvents.length;
  }

  async registerWithCompany(input: {
    full_name: string;
    email: string;
    password: string;
    company_name: string;
    company_code: string;
    base_currency: string;
    default_locale: LocaleCode;
  }): Promise<{
    sessionToken: string;
    companyToken: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary;
    authMode: 'supabase' | 'sandbox';
  }> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedCode = input.company_code.trim().toUpperCase();

    if (isSupabaseServerConfigured()) {
      const supabase = createUserScopedSupabaseClient();
      if (!supabase) {
        throw new AppError('SERVICE_UNAVAILABLE', 'Konfigurasi Supabase server belum lengkap.', 503);
      }

      const {data: authData, error: signUpError} = await supabase.auth.signUp({
        email: normalizedEmail,
        password: input.password,
        options: {
          data: {
            full_name: input.full_name.trim(),
          },
        },
      });

      if (signUpError || !authData.user || !authData.session?.access_token) {
        throw new AppError(
          'BAD_REQUEST',
          signUpError?.message || 'Pendaftaran Supabase gagal atau memerlukan verifikasi email.',
          400,
        );
      }

      const userClient = createUserScopedSupabaseClient(authData.session.access_token);
      if (!userClient) {
        throw new AppError('SERVICE_UNAVAILABLE', 'Gagal membuat sesi Supabase.', 503);
      }

      const {data: createdCompanyId, error: rpcError} = await userClient.rpc('create_company_with_owner', {
        p_company_code: normalizedCode,
        p_company_name: input.company_name.trim(),
        p_base_currency: input.base_currency,
        p_default_locale: input.default_locale,
        p_idempotency_key: crypto.randomUUID(),
      });

      if (rpcError || !createdCompanyId) {
        throw new AppError('CONFLICT', rpcError?.message || 'Gagal membuat perusahaan awal.', 409);
      }

      const sessionResult = await this.createSessionFromSupabaseAccessToken(
        authData.session.access_token,
        String(createdCompanyId),
      );
      if (!sessionResult.activeCompany) {
        throw new AppError('INTERNAL_ERROR', 'Perusahaan aktif gagal dimuat setelah registrasi.', 500);
      }
      return {
        ...sessionResult,
        activeCompany: sessionResult.activeCompany,
      };
    }

    if (this.emailToUserId.has(normalizedEmail)) {
      throw new AppError('CONFLICT', 'Email sudah terdaftar di sistem.', 409);
    }

    for (const company of this.companies.values()) {
      if (company.company_code === normalizedCode) {
        throw new AppError('CONFLICT', `Kode perusahaan '${normalizedCode}' sudah digunakan.`, 409);
      }
    }

    const userId = crypto.randomUUID();
    const companyId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const {salt, hash} = hashPassword(input.password);

    const profile: UserProfile = {
      id: userId,
      email: normalizedEmail,
      full_name: input.full_name.trim(),
      preferred_locale: input.default_locale,
      preferred_theme: 'light',
      table_density: 'compact',
      last_active_company_id: companyId,
      is_platform_admin: false,
      is_active: true,
    };

    const company: StoredCompanyRecord = {
      id: companyId,
      company_code: normalizedCode,
      company_name: input.company_name.trim(),
      legal_name: input.company_name.trim(),
      base_currency: input.base_currency.toUpperCase(),
      reporting_currency: input.base_currency.toUpperCase(),
      default_locale: input.default_locale,
      fiscal_start_month: 1,
      brand_color_tag: '#0F2942',
      status: 'ACTIVE',
      policy: defaultPolicy(companyId),
    };

    const membership: StoredMembershipRecord = {
      member_id: memberId,
      company_id: companyId,
      user_id: userId,
      membership_status: 'ACTIVE',
      roles: [{role_code: 'COMPANY_OWNER', role_name: 'Company Owner'}],
      permissions: FINOVA_PERMISSIONS.filter((perm) => perm !== 'platform.manage'),
    };

    // Atomic in-memory commit
    this.users.set(userId, {profile, passwordSalt: salt, passwordHash: hash});
    this.emailToUserId.set(normalizedEmail, userId);
    this.companies.set(companyId, company);
    this.memberships.push(membership);

    const localSession = this.createLocalSessionForUser(userId, companyId);
    if (!localSession.activeCompany) {
      throw new AppError('INTERNAL_ERROR', 'Perusahaan aktif gagal dimuat setelah registrasi.', 500);
    }
    return {
      ...localSession,
      activeCompany: localSession.activeCompany,
    };
  }

  async login(email: string, password: string): Promise<{
    sessionToken: string;
    companyToken: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary | null;
    authMode: 'supabase' | 'sandbox';
  }> {
    const normalizedEmail = email.trim().toLowerCase();

    if (isSupabaseServerConfigured()) {
      const supabase = createUserScopedSupabaseClient();
      if (!supabase) {
        throw new AppError('SERVICE_UNAVAILABLE', 'Konfigurasi Supabase server belum lengkap.', 503);
      }

      const {data, error} = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error || !data.session?.access_token) {
        throw new AppError('UNAUTHORIZED', 'Email atau kata sandi tidak valid.', 401);
      }

      return this.createSessionFromSupabaseAccessToken(data.session.access_token);
    }

    const userId = this.emailToUserId.get(normalizedEmail);
    if (!userId) {
      throw new AppError('UNAUTHORIZED', 'Email atau kata sandi tidak valid.', 401);
    }

    const record = this.users.get(userId);
    if (!record || !record.profile.is_active || !record.passwordHash) {
      throw new AppError('UNAUTHORIZED', 'Email atau kata sandi tidak valid.', 401);
    }

    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      throw new AppError('UNAUTHORIZED', 'Email atau kata sandi tidak valid.', 401);
    }

    return this.createLocalSessionForUser(userId, record.profile.last_active_company_id);
  }

  loginDevSample(preferredCompanyId?: string): {
    sessionToken: string;
    companyToken: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary;
    authMode: 'sandbox';
  } {
    const env = getServerEnv();
    if (env.hasSupabaseConfig) {
      throw new AppError('FORBIDDEN', 'Mode demo sandbox dinonaktifkan saat proyek Supabase produksi aktif.', 403);
    }

    const allowedDemoCompanies = new Set([DEV_SAMPLE_IDS.COMP_1_ID, DEV_SAMPLE_IDS.COMP_2_ID]);
    const targetCompanyId = preferredCompanyId || DEV_SAMPLE_IDS.COMP_1_ID;
    if (!allowedDemoCompanies.has(targetCompanyId)) {
      throw new AppError(
        'TENANT_ACCESS_DENIED',
        'Perusahaan demo yang diminta tidak diizinkan untuk akses sampel.',
        403,
      );
    }

    const result = this.createLocalSessionForUser(DEV_SAMPLE_IDS.USER_ID, targetCompanyId);
    if (!result.activeCompany) {
      throw new AppError('INTERNAL_ERROR', 'Konfigurasi sampel pengembangan tidak valid.', 500);
    }
    return {
      ...result,
      activeCompany: result.activeCompany,
      authMode: 'sandbox',
    };
  }

  private async createSessionFromSupabaseAccessToken(
    accessToken: string,
    preferredCompanyId?: string | null,
  ): Promise<{
    sessionToken: string;
    companyToken: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary | null;
    authMode: 'supabase';
  }> {
    const userClient = createUserScopedSupabaseClient(accessToken);
    if (!userClient) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Supabase client tidak tersedia.', 503);
    }

    const {data: userData, error: userError} = await userClient.auth.getUser(accessToken);
    if (userError || !userData.user) {
      throw new AppError('UNAUTHORIZED', 'Sesi Supabase tidak valid.', 401);
    }

    const authUser = userData.user;
    const {data: profileRow} = await userClient
      .from('profiles')
      .select('*')
      .eq('id', authUser.id)
      .maybeSingle();

    const user: UserProfile = {
      id: authUser.id,
      email: profileRow?.email || authUser.email || '',
      full_name: profileRow?.full_name || authUser.user_metadata?.full_name || authUser.email || 'User',
      preferred_locale: profileRow?.preferred_locale === 'en' ? 'en' : 'id',
      preferred_theme: profileRow?.preferred_theme === 'dark' ? 'dark' : 'light',
      table_density: profileRow?.table_density === 'comfortable' ? 'comfortable' : 'compact',
      last_active_company_id: profileRow?.last_active_company_id || null,
      is_platform_admin: Boolean(profileRow?.is_platform_admin),
      is_active: profileRow?.is_active ?? true,
    };

    const {data: memberRows} = await userClient
      .from('company_members')
      .select(
        `
        id,
        company_id,
        status,
        companies (
          id,
          company_code,
          company_name,
          legal_name,
          base_currency,
          default_locale,
          fiscal_start_month,
          brand_color_tag,
          status,
          company_policies (*)
        ),
        member_role_assignments (
          roles (
            role_code,
            role_name,
            role_permissions (
              permissions (permission_key)
            )
          )
        )
      `,
      )
      .eq('user_id', authUser.id)
      .eq('status', 'ACTIVE');

    const memberships: CompanyMembershipSummary[] = (memberRows || [])
      .filter((row: Record<string, unknown>) => Boolean(row.companies))
      .map((row: Record<string, unknown>) => {
        const company = row.companies as Record<string, unknown>;
        const rawPolicies = company.company_policies;
        const policyObj = Array.isArray(rawPolicies) ? rawPolicies[0] : rawPolicies;
        const roleAssignments = (row.member_role_assignments as Array<Record<string, unknown>>) || [];
        const roles: Array<{role_code: string; role_name: string}> = [];
        const permSet = new Set<string>();

        for (const ra of roleAssignments) {
          const r = ra.roles as Record<string, unknown> | undefined;
          if (r) {
            roles.push({
              role_code: String(r.role_code || ''),
              role_name: String(r.role_name || ''),
            });
            const rps = (r.role_permissions as Array<Record<string, unknown>>) || [];
            for (const rp of rps) {
              const perm = rp.permissions as Record<string, unknown> | undefined;
              if (perm?.permission_key) {
                permSet.add(String(perm.permission_key));
              }
            }
          }
        }

        const cId = String(company.id);
        return {
          member_id: String(row.id),
          company_id: cId,
          company_code: String(company.company_code),
          company_name: String(company.company_name),
          legal_name: company.legal_name ? String(company.legal_name) : null,
          base_currency: String(company.base_currency || 'IDR'),
          default_locale: company.default_locale === 'en' ? 'en' : 'id',
          fiscal_start_month: Number(company.fiscal_start_month || 1),
          brand_color_tag: String(company.brand_color_tag || '#0F2942'),
          status: (company.status as 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED') || 'ACTIVE',
          membership_status: (row.status as 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'REVOKED') || 'ACTIVE',
          roles,
          permissions: Array.from(permSet),
          policy: policyObj
            ? {
                ...defaultPolicy(cId),
                ...(policyObj as Partial<CompanyPolicySummary>),
                company_id: cId,
              }
            : defaultPolicy(cId),
        };
      });

    const targetCompanyId = preferredCompanyId || user.last_active_company_id || memberships[0]?.company_id || '';
    const activeCompany = memberships.find((m) => m.company_id === targetCompanyId) || memberships[0] || null;

    const sid = crypto.randomUUID();
    const now = Date.now();
    this.sessions.set(sid, {
      sid,
      userId: user.id,
      authMode: 'supabase',
      supabaseAccessToken: accessToken,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });

    return {
      sessionToken: signTokenPayload(sid),
      companyToken: activeCompany ? signTokenPayload(activeCompany.company_id) : '',
      user,
      memberships,
      activeCompany,
      authMode: 'supabase',
    };
  }

  private createLocalSessionForUser(
    userId: string,
    preferredCompanyId?: string | null,
  ): {
    sessionToken: string;
    companyToken: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary | null;
    authMode: 'sandbox';
  } {
    const record = this.users.get(userId);
    if (!record || !record.profile.is_active) {
      throw new AppError('UNAUTHORIZED', 'Pengguna tidak ditemukan atau tidak aktif.', 401);
    }

    const memberships = this.getLocalMembershipsForUser(userId);
    const activeCompany =
      memberships.find((m) => m.company_id === preferredCompanyId) || memberships[0] || null;

    const sid = crypto.randomUUID();
    const now = Date.now();
    this.sessions.set(sid, {
      sid,
      userId,
      authMode: 'sandbox',
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });

    return {
      sessionToken: signTokenPayload(sid),
      companyToken: activeCompany ? signTokenPayload(activeCompany.company_id) : '',
      user: {...record.profile},
      memberships,
      activeCompany,
      authMode: 'sandbox',
    };
  }

  private getLocalMembershipsForUser(userId: string): CompanyMembershipSummary[] {
    const results: CompanyMembershipSummary[] = [];
    for (const m of this.memberships) {
      if (m.user_id !== userId || m.membership_status !== 'ACTIVE') {
        continue;
      }
      const company = this.companies.get(m.company_id);
      if (!company || company.status !== 'ACTIVE') {
        continue;
      }
      results.push({
        member_id: m.member_id,
        company_id: company.id,
        company_code: company.company_code,
        company_name: company.company_name,
        legal_name: company.legal_name,
        base_currency: company.base_currency,
        default_locale: company.default_locale,
        fiscal_start_month: company.fiscal_start_month,
        brand_color_tag: company.brand_color_tag,
        status: company.status,
        membership_status: m.membership_status,
        roles: m.roles,
        permissions: m.permissions,
        policy: company.policy,
      });
    }
    return results;
  }

  async resolveSession(
    rawSessionCookie: string | undefined,
    rawCompanyCookie: string | undefined,
  ): Promise<{
    sid: string;
    authMode: 'supabase' | 'sandbox';
    supabaseAccessToken?: string;
    user: UserProfile;
    memberships: CompanyMembershipSummary[];
    activeCompany: CompanyMembershipSummary | null;
    companyCookieInvalid: boolean;
  } | null> {
    const sid = verifySignedToken(rawSessionCookie);
    if (!sid) {
      return null;
    }

    const session = this.sessions.get(sid);
    if (!session || session.expiresAt < Date.now()) {
      if (session) {
        this.sessions.delete(sid);
      }
      return null;
    }

    // Verify company cookie signature if provided
    let requestedCompanyId: string | null = null;
    let companyCookieInvalid = false;
    if (rawCompanyCookie) {
      requestedCompanyId = verifySignedToken(rawCompanyCookie);
      if (!requestedCompanyId) {
        companyCookieInvalid = true;
      }
    }

    if (session.authMode === 'supabase' && session.supabaseAccessToken) {
      const refreshed = await this.createSessionFromSupabaseAccessToken(
        session.supabaseAccessToken,
        requestedCompanyId,
      );
      // Clean up temporary newly-minted sid, preserve existing sid
      const tempSid = verifySignedToken(refreshed.sessionToken);
      if (tempSid && tempSid !== sid) {
        this.sessions.delete(tempSid);
      }
      const hasValidMembership = requestedCompanyId
        ? refreshed.memberships.some((m) => m.company_id === requestedCompanyId)
        : true;
      return {
        sid,
        authMode: 'supabase',
        supabaseAccessToken: session.supabaseAccessToken,
        user: refreshed.user,
        memberships: refreshed.memberships,
        activeCompany: refreshed.activeCompany,
        companyCookieInvalid: companyCookieInvalid || !hasValidMembership,
      };
    }

    const userRecord = this.users.get(session.userId);
    if (!userRecord || !userRecord.profile.is_active) {
      return null;
    }

    const memberships = this.getLocalMembershipsForUser(session.userId);
    if (requestedCompanyId) {
      const matched = memberships.find((m) => m.company_id === requestedCompanyId);
      if (!matched) {
        return {
          sid,
          authMode: 'sandbox',
          user: {...userRecord.profile},
          memberships,
          activeCompany: null,
          companyCookieInvalid: true,
        };
      }
      return {
        sid,
        authMode: 'sandbox',
        user: {...userRecord.profile},
        memberships,
        activeCompany: matched,
        companyCookieInvalid,
      };
    }

    const fallback =
      memberships.find((m) => m.company_id === userRecord.profile.last_active_company_id) ||
      memberships[0] ||
      null;

    return {
      sid,
      authMode: 'sandbox',
      user: {...userRecord.profile},
      memberships,
      activeCompany: fallback,
      companyCookieInvalid,
    };
  }

  async switchActiveCompany(
    sid: string,
    companyId: string,
  ): Promise<{companyToken: string; activeCompany: CompanyMembershipSummary}> {
    const session = this.sessions.get(sid);
    if (!session || session.expiresAt < Date.now()) {
      throw new AppError('UNAUTHORIZED', 'Sesi tidak valid atau telah kedaluwarsa.', 401);
    }

    const resolved = await this.resolveSession(signTokenPayload(sid), undefined);
    if (!resolved) {
      throw new AppError('UNAUTHORIZED', 'Sesi tidak valid.', 401);
    }

    const membership = resolved.memberships.find((m) => m.company_id === companyId);
    if (!membership) {
      throw new AppError(
        'TENANT_ACCESS_DENIED',
        'Akses ditolak: Anda bukan anggota aktif dari perusahaan yang diminta.',
        403,
      );
    }

    if (session.authMode === 'supabase' && session.supabaseAccessToken) {
      const userClient = createUserScopedSupabaseClient(session.supabaseAccessToken);
      if (userClient) {
        await userClient
          .from('profiles')
          .update({last_active_company_id: companyId})
          .eq('id', session.userId);
      }
    } else {
      const userRecord = this.users.get(session.userId);
      if (userRecord) {
        userRecord.profile.last_active_company_id = companyId;
      }
    }

    return {
      companyToken: signTokenPayload(companyId),
      activeCompany: membership,
    };
  }

  async updateProfile(
    sid: string,
    patch: {
      full_name?: string;
      preferred_locale?: LocaleCode;
      preferred_theme?: ThemeMode;
      table_density?: TableDensity;
    },
  ): Promise<UserProfile> {
    const session = this.sessions.get(sid);
    if (!session || session.expiresAt < Date.now()) {
      throw new AppError('UNAUTHORIZED', 'Sesi tidak valid.', 401);
    }

    if (session.authMode === 'supabase' && session.supabaseAccessToken) {
      const userClient = createUserScopedSupabaseClient(session.supabaseAccessToken);
      if (!userClient) {
        throw new AppError('SERVICE_UNAVAILABLE', 'Supabase tidak tersedia.', 503);
      }
      const {error} = await userClient
        .from('profiles')
        .update(patch)
        .eq('id', session.userId);
      if (error) {
        throw new AppError('BAD_REQUEST', error.message, 400);
      }
      const resolved = await this.resolveSession(signTokenPayload(sid), undefined);
      if (!resolved) {
        throw new AppError('UNAUTHORIZED', 'Sesi berakhir.', 401);
      }
      return resolved.user;
    }

    const record = this.users.get(session.userId);
    if (!record) {
      throw new AppError('NOT_FOUND', 'Profil pengguna tidak ditemukan.', 404);
    }

    record.profile = {
      ...record.profile,
      ...patch,
    };
    return {...record.profile};
  }

  logout(rawSessionCookie: string | undefined): void {
    const sid = verifySignedToken(rawSessionCookie);
    if (sid) {
      this.sessions.delete(sid);
    }
  }

  listAccessibleCompaniesForUser(userId: string): Array<{
    company_id: string;
    company_code: string;
    company_name: string;
    legal_name: string | null;
    base_currency: string;
    reporting_currency: string;
    default_locale: LocaleCode;
    fiscal_start_month: number;
    status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    roles: Array<{role_code: string; role_name: string}>;
    permissions: string[];
    policy: CompanyPolicySummary;
  }> {
    const list: Array<{
      company_id: string;
      company_code: string;
      company_name: string;
      legal_name: string | null;
      base_currency: string;
      reporting_currency: string;
      default_locale: LocaleCode;
      fiscal_start_month: number;
      status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
      roles: Array<{role_code: string; role_name: string}>;
      permissions: string[];
      policy: CompanyPolicySummary;
    }> = [];
    for (const m of this.memberships) {
      if (m.user_id !== userId || m.membership_status !== 'ACTIVE') continue;
      const company = this.companies.get(m.company_id);
      if (!company) continue;
      list.push({
        company_id: company.id,
        company_code: company.company_code,
        company_name: company.company_name,
        legal_name: company.legal_name,
        base_currency: company.base_currency,
        reporting_currency: company.reporting_currency,
        default_locale: company.default_locale,
        fiscal_start_month: company.fiscal_start_month,
        status: company.status,
        roles: m.roles,
        permissions: m.permissions,
        policy: company.policy,
      });
    }
    return list;
  }

  createAdditionalCompanyForUser(
    userId: string,
    input: {
      company_code: string;
      company_name: string;
      legal_name?: string | null;
      base_currency: string;
      reporting_currency?: string;
      default_locale: LocaleCode;
      fiscal_start_month: number;
    },
  ): StoredCompanyRecord {
    const normalizedCode = input.company_code.trim().toUpperCase();
    for (const c of this.companies.values()) {
      if (c.company_code === normalizedCode) {
        throw new AppError('CONFLICT', `Kode perusahaan '${normalizedCode}' sudah digunakan.`, 409);
      }
    }
    const user = this.users.get(userId);
    if (!user) {
      throw new AppError('UNAUTHORIZED', 'Pengguna tidak ditemukan.', 401);
    }

    const companyId = crypto.randomUUID();
    const company: StoredCompanyRecord = {
      id: companyId,
      company_code: normalizedCode,
      company_name: input.company_name.trim(),
      legal_name: input.legal_name?.trim() || input.company_name.trim(),
      base_currency: input.base_currency.toUpperCase(),
      reporting_currency: (input.reporting_currency || input.base_currency).toUpperCase(),
      default_locale: input.default_locale,
      fiscal_start_month: input.fiscal_start_month,
      brand_color_tag: '#0F2942',
      status: 'ACTIVE',
      policy: defaultPolicy(companyId),
    };

    const membership: StoredMembershipRecord = {
      member_id: crypto.randomUUID(),
      company_id: companyId,
      user_id: userId,
      membership_status: 'ACTIVE',
      roles: [{role_code: 'COMPANY_OWNER', role_name: 'Company Owner'}],
      permissions: FINOVA_PERMISSIONS.filter((p) => p !== 'platform.manage'),
    };

    // Atomic creation: company + policy + owner membership committed together
    this.companies.set(companyId, company);
    this.memberships.push(membership);
    return {...company, policy: {...company.policy}};
  }

  updateCompanyRecord(
    companyId: string,
    patch: {
      company_name?: string;
      legal_name?: string | null;
      base_currency?: string;
      reporting_currency?: string;
      default_locale?: LocaleCode;
      fiscal_start_month?: number;
      status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    },
  ): StoredCompanyRecord {
    const existing = this.companies.get(companyId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Perusahaan tidak ditemukan.', 404);
    }
    const updated: StoredCompanyRecord = {
      ...existing,
      ...patch,
      company_name: patch.company_name !== undefined ? patch.company_name.trim() : existing.company_name,
      legal_name:
        patch.legal_name !== undefined
          ? patch.legal_name
            ? patch.legal_name.trim()
            : null
          : existing.legal_name,
    };
    this.companies.set(companyId, updated);
    return {...updated, policy: {...updated.policy}};
  }

  updateCompanyPolicyRecord(
    companyId: string,
    patch: Partial<CompanyPolicySummary>,
  ): CompanyPolicySummary {
    const existing = this.companies.get(companyId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Perusahaan tidak ditemukan.', 404);
    }
    existing.policy = {
      ...existing.policy,
      ...patch,
      company_id: companyId,
    };
    this.companies.set(companyId, existing);
    return {...existing.policy};
  }

  getCompanyRecord(companyId: string): StoredCompanyRecord | null {
    const c = this.companies.get(companyId);
    return c ? {...c, policy: {...c.policy}} : null;
  }

  listMembersForCompany(companyId: string): Array<{
    member_id: string;
    user_id: string;
    email: string;
    full_name: string;
    membership_status: string;
    roles: Array<{role_code: string; role_name: string}>;
  }> {
    return this.memberships
      .filter((m) => m.company_id === companyId)
      .map((m) => {
        const u = this.users.get(m.user_id)?.profile;
        return {
          member_id: m.member_id,
          user_id: m.user_id,
          email: u?.email || 'unknown@finova.local',
          full_name: u?.full_name || 'FINOVA Member',
          membership_status: m.membership_status,
          roles: m.roles,
        };
      });
  }

  listInvitationsForCompany(companyId: string): CompanyInvitationRecord[] {
    return this.invitations.filter((inv) => inv.company_id === companyId);
  }

  createInvitation(
    companyId: string,
    invitedByUserId: string,
    email: string,
    roleCode: string,
  ): CompanyInvitationRecord {
    const normalized = email.trim().toLowerCase();
    const existingPending = this.invitations.find(
      (i) => i.company_id === companyId && i.email === normalized && i.status === 'PENDING',
    );
    if (existingPending) {
      throw new AppError('CONFLICT', `Undangan aktif untuk '${normalized}' sudah ada.`, 409);
    }
    const inv: CompanyInvitationRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      email: normalized,
      role_code: roleCode,
      status: 'PENDING',
      invited_by_user_id: invitedByUserId,
      created_at: new Date().toISOString(),
    };
    this.invitations.unshift(inv);
    return inv;
  }
}

export const authStore = new FinovaAuthStore();
