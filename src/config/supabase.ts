import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from './apiConfig.ts';

let client: SupabaseClient | null = null;

/**
 * Lazily instantiate the Supabase browser client using only the public anon key.
 * Never store or import service_role keys in frontend code.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY trong biến môi trường.'
    );
  }
  if (!/^https?:\/\//i.test(SUPABASE_URL)) {
    throw new Error(
      'VITE_SUPABASE_URL không hợp lệ (cần bắt đầu bằng https://).'
    );
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}
