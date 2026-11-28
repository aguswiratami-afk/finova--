import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {getClientEnv} from '@/src/config/env';

let browserClient: SupabaseClient | null = null;

export function getBrowserSupabaseClient(): SupabaseClient | null {
  const {supabaseUrl, supabaseAnonKey} = getClientEnv();
  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  if (!browserClient) {
    browserClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }

  return browserClient;
}
