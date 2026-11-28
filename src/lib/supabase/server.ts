import {createClient, type SupabaseClient} from '@supabase/supabase-js';

export function getServerSupabaseConfig(): {
  url: string | null;
  anonKey: string | null;
  serviceRoleKey: string | null;
} {
  const rawUrl = process.env.SUPABASE_URL?.trim() || '';
  let url: string | null = null;
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        url = parsed.origin;
      }
    } catch {
      url = null;
    }
  }
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim() || null;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
  return {url, anonKey, serviceRoleKey};
}

export function isSupabaseServerConfigured(): boolean {
  const {url, anonKey} = getServerSupabaseConfig();
  return Boolean(url && anonKey);
}

/**
 * Creates a request-scoped Supabase client impersonating the authenticated
 * user's JWT so PostgreSQL RLS policies remain strictly enforced.
 */
export function createUserScopedSupabaseClient(accessToken?: string): SupabaseClient | null {
  const {url, anonKey} = getServerSupabaseConfig();
  if (!url || !anonKey) {
    return null;
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(accessToken
      ? {
          global: {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        }
      : {}),
  });
}

/**
 * Creates an elevated service-role client strictly for trusted server jobs.
 * Never import this module in client-side components.
 */
export function createServiceRoleSupabaseClient(): SupabaseClient | null {
  const {url, serviceRoleKey} = getServerSupabaseConfig();
  if (!url || !serviceRoleKey) {
    return null;
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
