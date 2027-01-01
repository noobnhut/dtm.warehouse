/**
 * Centralized Supabase configuration.
 * All application data, Auth, and Storage run directly through Supabase.
 */

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
export const SUPABASE_EMAIL_DOMAIN =
  (import.meta.env.VITE_SUPABASE_EMAIL_DOMAIN ?? 'quetdon.local').trim().toLowerCase() || 'quetdon.local';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const STORAGE_BUCKETS = {
  clips: 'return-clips',
  avatars: 'avatars',
  productImages: 'product-images',
} as const;

/**
 * Convert short warehouse username (e.g. "dustyman.danh") to a deterministic email
 * for Supabase Auth password login, or keep full email untouched.
 */
export function usernameToSupabaseEmail(input: string): string {
  const clean = input.trim().toLowerCase();
  if (!clean) return '';
  return clean.includes('@') ? clean : `${clean}@${SUPABASE_EMAIL_DOMAIN}`;
}
