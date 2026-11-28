import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {useTheme} from '@/src/features/theme/ThemeContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import type {
  AuthSessionPayload,
  CompanyMembershipSummary,
  LocaleCode,
  TableDensity,
  ThemeMode,
  UserProfile,
} from '@/src/types/domain';
import type {LoginInput, RegisterInput} from '@/src/lib/validation/auth';

interface AuthContextValue {
  loading: boolean;
  authenticated: boolean;
  authMode: 'supabase' | 'sandbox';
  devSampleEnabled: boolean;
  user: UserProfile | null;
  activeCompany: CompanyMembershipSummary | null;
  memberships: CompanyMembershipSummary[];
  workspaceEpoch: number;
  refreshSession: () => Promise<void>;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  loginDevSample: (companyId?: string) => Promise<void>;
  logout: () => Promise<void>;
  switchCompany: (companyId: string) => Promise<void>;
  updateProfile: (patch: {
    full_name?: string;
    preferred_locale?: LocaleCode;
    preferred_theme?: ThemeMode;
    table_density?: TableDensity;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: React.ReactNode}) {
  const {setLocale} = useI18n();
  const {setTheme} = useTheme();

  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthSessionPayload | null>(null);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);

  const syncUserPreferences = useCallback(
    (user: UserProfile | null, activeCompany: CompanyMembershipSummary | null) => {
      if (user) {
        setLocale(user.preferred_locale);
        setTheme(user.preferred_theme);
      } else if (activeCompany) {
        setLocale(activeCompany.default_locale);
      }
    },
    [setLocale, setTheme],
  );

  const refreshSession = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<AuthSessionPayload>('/api/auth/session');
      setSession(data);
      syncUserPreferences(data.user, data.active_company);
    } finally {
      setLoading(false);
    }
  }, [syncUserPreferences]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = useCallback(
    async (input: LoginInput) => {
      const data = await apiRequest<AuthSessionPayload>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      setSession(data);
      syncUserPreferences(data.user, data.active_company);
      setWorkspaceEpoch((e) => e + 1);
    },
    [syncUserPreferences],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const data = await apiRequest<AuthSessionPayload>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      setSession(data);
      syncUserPreferences(data.user, data.active_company);
      setWorkspaceEpoch((e) => e + 1);
    },
    [syncUserPreferences],
  );

  const loginDevSample = useCallback(
    async (companyId?: string) => {
      const data = await apiRequest<AuthSessionPayload>('/api/auth/dev-sample', {
        method: 'POST',
        body: companyId ? JSON.stringify({company_id: companyId}) : undefined,
      });
      setSession(data);
      syncUserPreferences(data.user, data.active_company);
      setWorkspaceEpoch((e) => e + 1);
    },
    [syncUserPreferences],
  );

  const logout = useCallback(async () => {
    await apiRequest<{logged_out: boolean}>('/api/auth/logout', {
      method: 'POST',
    });
    setSession((prev) => ({
      authenticated: false,
      auth_mode: prev?.auth_mode || 'sandbox',
      dev_sample_enabled: prev?.dev_sample_enabled ?? false,
      user: null,
      active_company: null,
      memberships: [],
      request_id: '',
    }));
    setWorkspaceEpoch((e) => e + 1);
  }, []);

  const switchCompany = useCallback(async (companyId: string) => {
    const res = await apiRequest<{active_company: CompanyMembershipSummary}>('/api/auth/company', {
      method: 'POST',
      body: JSON.stringify({company_id: companyId}),
    });
    setSession((prev) =>
      prev
        ? {
            ...prev,
            active_company: res.active_company,
          }
        : prev,
    );
    // Increment workspaceEpoch so all tenant-scoped data hooks re-fetch cleanly
    setWorkspaceEpoch((e) => e + 1);
  }, []);

  const updateProfile = useCallback(
    async (patch: {
      full_name?: string;
      preferred_locale?: LocaleCode;
      preferred_theme?: ThemeMode;
      table_density?: TableDensity;
    }) => {
      const res = await apiRequest<{user: UserProfile}>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSession((prev) => (prev ? {...prev, user: res.user} : prev));
      syncUserPreferences(res.user, session?.active_company || null);
    },
    [session?.active_company, syncUserPreferences],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      authenticated: Boolean(session?.authenticated && session.user),
      authMode: session?.auth_mode || 'sandbox',
      devSampleEnabled: Boolean(session?.dev_sample_enabled),
      user: session?.user || null,
      activeCompany: session?.active_company || null,
      memberships: session?.memberships || [],
      workspaceEpoch,
      refreshSession,
      login,
      register,
      loginDevSample,
      logout,
      switchCompany,
      updateProfile,
    }),
    [
      loading,
      session,
      workspaceEpoch,
      refreshSession,
      login,
      register,
      loginDevSample,
      logout,
      switchCompany,
      updateProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
