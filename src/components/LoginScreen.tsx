import { useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, User } from 'lucide-react';
import { isSupabaseConfigured } from '../config/apiConfig.ts';
import type { AuthUserProfile } from '../types/models.ts';
import { apiFetch } from '../utils/api.ts';

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUserProfile) => void;
}

export function LoginScreen({ onLoginSuccess }: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password }),
      });
      const data = (await res.json()) as AuthUserProfile & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Sai tên đăng nhập hoặc mật khẩu.');
        return;
      }
      onLoginSuccess(data);
    } catch {
      setErrorMsg('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#F4F7F6] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-200/80">
        <div className="flex items-center gap-3.5">
          <img
            src="/icon.svg"
            alt="Biểu tượng Quét Đơn"
            className="h-12 w-12 shrink-0 rounded-2xl"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Quét Đơn</h1>
            <p className="text-xs text-slate-500">Hệ thống vận đơn &amp; tìm hàng nội bộ</p>
          </div>
        </div>

        {!isSupabaseConfigured && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
            Chưa cấu hình <span className="font-mono font-semibold">VITE_SUPABASE_URL</span> và{' '}
            <span className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</span> trong file{' '}
            <span className="font-mono">.env</span>.
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700">
              Tên đăng nhập
            </label>
            <div className="relative mt-1.5">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="dustyman.ten"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
              Mật khẩu
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98] disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>

        <p className="mt-5 border-t border-slate-100 pt-4 text-center text-xs leading-relaxed text-slate-500">
          Dùng tài khoản kho theo định dạng{' '}
          <span className="font-mono font-semibold text-slate-700">dustyman.&lt;tên&gt;</span>.
          Lần đầu đăng nhập sẽ yêu cầu đổi mật khẩu cá nhân.
        </p>
      </div>
    </div>
  );
}
