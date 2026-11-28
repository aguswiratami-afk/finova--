export interface ClientEnvConfig {
  appName: string;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  hasPublicSupabaseConfig: boolean;
}

export function getClientEnv(): ClientEnvConfig {
  const appName = import.meta.env.VITE_APP_NAME?.trim() || 'FINOVA';
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || null;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || null;

  return {
    appName,
    supabaseUrl,
    supabaseAnonKey,
    hasPublicSupabaseConfig: Boolean(supabaseUrl && supabaseAnonKey),
  };
}
