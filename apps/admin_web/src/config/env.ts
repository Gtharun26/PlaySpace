export interface AdminPublicConfig {
  apiBaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  isConfigured: boolean;
}

/**
 * Loads strictly public Vite configuration (`VITE_*` variables).
 * Never stores or reads backend secrets (service-role keys or LiveKit secrets).
 */
export function getAdminPublicConfig(
  rawEnv: Record<string, unknown> = import.meta.env,
): AdminPublicConfig {
  const apiBaseUrl =
    typeof rawEnv.VITE_API_BASE_URL === 'string' &&
    rawEnv.VITE_API_BASE_URL.trim().length > 0
      ? rawEnv.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
      : 'http://localhost:3000/api/v1';

  const supabaseUrl =
    typeof rawEnv.VITE_SUPABASE_URL === 'string'
      ? rawEnv.VITE_SUPABASE_URL.trim()
      : '';

  const supabaseAnonKey =
    typeof rawEnv.VITE_SUPABASE_ANON_KEY === 'string'
      ? rawEnv.VITE_SUPABASE_ANON_KEY.trim()
      : '';

  const isConfigured =
    supabaseUrl.startsWith('http') &&
    !supabaseUrl.includes('your-project-ref') &&
    supabaseAnonKey.length > 0 &&
    !supabaseAnonKey.includes('your-supabase-anon-key');

  return {
    apiBaseUrl,
    supabaseUrl,
    supabaseAnonKey,
    isConfigured,
  };
}
