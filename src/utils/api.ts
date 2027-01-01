import { isSupabaseConfigured } from '../config/apiConfig.ts';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

/**
 * Unified API entry point routing all `/api/*` requests directly to Supabase
 * (Auth + PostgREST + Storage + Edge Functions).
 */
export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input.toString();

  let res: Response;
  if (urlStr.startsWith('/api/') || urlStr.includes('/api/')) {
    if (!isSupabaseConfigured) {
      res = new Response(
        JSON.stringify({
          error: 'Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY trong biến môi trường (.env).',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    } else {
      const { supabaseApiFetch } = await import('../services/supabaseAdapter.ts');
      res = await supabaseApiFetch(input, init);
    }
  } else {
    res = await fetch(input, init);
  }

  if (res.status === 401 && !urlStr.includes('/api/auth/login') && !urlStr.includes('/api/auth/me')) {
    unauthorizedHandler?.();
  }

  return res;
}
