import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  KeyRound,
  LogOut,
  X,
} from 'lucide-react';
import type { AuthUserProfile } from '../types/models.ts';
import { apiFetch } from '../utils/api.ts';
import { PASSWORD_POLICY_HINT, validatePasswordPolicy } from '../utils/passwordPolicy.ts';

interface ProfileModalProps {
  open: boolean;
  user: AuthUserProfile;
  forcePasswordChange?: boolean;
  onClose: () => void;
  onUserUpdated: (user: AuthUserProfile) => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

export function getInitials(name?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileModal({
  open,
  user,
  forcePasswordChange = false,
  onClose,
  onUserUpdated,
  onLogout,
  onNotify,
}: ProfileModalProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [savingName, setSavingName] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(user.displayName);
      setAvatarFailed(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordError('');
    }
  }, [open, user.displayName, user.avatarUrl]);

  if (!open) return null;

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean) {
      onNotify('Tên hiển thị không được để trống.');
      return;
    }
    setSavingName(true);
    try {
      const res = await apiFetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: clean }),
      });
      const data = (await res.json()) as { displayName?: string; error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Không cập nhật được tên hiển thị.');
        return;
      }
      onUserUpdated({ ...user, displayName: data.displayName || clean });
      onNotify('Đã cập nhật tên hiển thị.');
    } catch {
      onNotify('Lỗi kết nối máy chủ.');
    } finally {
      setSavingName(false);
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onNotify('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Ảnh đại diện tối đa 2 MB.');
      return;
    }

    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('avatar', file);
      const res = await apiFetch('/api/profile/avatar', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as { avatarUrl?: string; error?: string };
      if (!res.ok || !data.avatarUrl) {
        onNotify(data.error || 'Không tải lên được ảnh đại diện.');
        return;
      }
      setAvatarFailed(false);
      const sep = data.avatarUrl.includes('?') ? '&' : '?';
      onUserUpdated({ ...user, avatarUrl: `${data.avatarUrl}${sep}t=${Date.now()}` });
      onNotify('Đã cập nhật ảnh đại diện.');
    } catch {
      onNotify('Lỗi kết nối khi tải ảnh đại diện.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');

    if (!currentPassword || !newPassword) {
      setPasswordError('Vui lòng nhập mật khẩu hiện tại và mật khẩu mới.');
      return;
    }
    const pwCheck = validatePasswordPolicy(newPassword, user.username);
    if (!pwCheck.ok) {
      setPasswordError(pwCheck.error);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Xác nhận mật khẩu mới không khớp.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiFetch('/api/profile/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setPasswordError(data.error || 'Không đổi được mật khẩu.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onUserUpdated({ ...user, mustChangePassword: false });
      onNotify('Đã đổi mật khẩu thành công.');
      if (forcePasswordChange) {
        onClose();
      }
    } catch {
      setPasswordError('Lỗi kết nối máy chủ.');
    } finally {
      setSavingPassword(false);
    }
  };

  const showImg = Boolean(user.avatarUrl) && !avatarFailed;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-2xl">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {forcePasswordChange ? 'Đổi mật khẩu lần đầu' : 'Hồ sơ tài khoản'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              <span className="font-mono">{user.username}</span>
              {' · '}
              <span
                className={
                  user.role === 'quản lý'
                    ? 'font-semibold text-[#D97706]'
                    : 'font-medium text-[#0F766E]'
                }
              >
                {user.role === 'quản lý' ? 'Quản lý' : 'Nhân viên'}
              </span>
            </p>
          </div>
          {!forcePasswordChange && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              aria-label="Đóng"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {forcePasswordChange && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              Tài khoản của bạn đang dùng mật khẩu khởi tạo. Hãy đặt mật khẩu mới ({PASSWORD_POLICY_HINT.toLowerCase()}) trước khi vào làm việc.
            </span>
          </div>
        )}

        {/* Avatar & Display Name (hidden only during forced first-time password screen to stay focused) */}
        {!forcePasswordChange && (
          <div className="mt-5 space-y-4 border-b border-slate-100 pb-5">
            <div className="flex items-center gap-4">
              <div className="relative">
                {showImg ? (
                  <img
                    src={user.avatarUrl!}
                    alt={user.displayName}
                    onError={() => setAvatarFailed(true)}
                    className="h-16 w-16 rounded-2xl object-cover ring-1 ring-slate-200"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-teal-50 text-lg font-bold text-[#0F766E] ring-1 ring-teal-200/70">
                    {getInitials(user.displayName)}
                  </div>
                )}
                <button
                  type="button"
                  disabled={uploadingAvatar}
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute -bottom-1.5 -right-1.5 flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white shadow hover:bg-slate-800 disabled:opacity-60"
                  title="Đổi ảnh đại diện"
                  aria-label="Đổi ảnh đại diện"
                >
                  <Camera className="h-3.5 w-3.5" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleAvatarSelected(e)}
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900">{user.displayName}</p>
                <p className="text-xs text-slate-500">
                  {uploadingAvatar ? 'Đang tải ảnh lên...' : 'PNG, JPG, WEBP tối đa 2 MB'}
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveName} className="space-y-2">
              <label htmlFor="profile-display-name" className="block text-xs font-semibold text-slate-700">
                Tên hiển thị (tự động chọn ở mục Đóng gói)
              </label>
              <div className="flex gap-2">
                <input
                  id="profile-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingName}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                >
                  <Check className="h-4 w-4" />
                  Lưu
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Change Password Form */}
        <form onSubmit={handleChangePassword} className="mt-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <KeyRound className="h-4 w-4 text-[#0F766E]" />
            Đổi mật khẩu
          </div>

          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Mật khẩu hiện tại"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Mật khẩu mới (8+ ký tự, gồm chữ & số)"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Nhập lại mật khẩu mới"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
          />

          {passwordError && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {passwordError}
            </p>
          )}

          <button
            type="submit"
            disabled={savingPassword}
            className={`min-h-[46px] w-full rounded-xl text-sm font-semibold text-white transition disabled:opacity-60 ${
              forcePasswordChange
                ? 'bg-[#D97706] hover:bg-[#B45309]'
                : 'bg-slate-900 hover:bg-slate-800'
            }`}
          >
            {savingPassword ? 'Đang cập nhật...' : 'Cập nhật mật khẩu'}
          </button>
        </form>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-700 transition hover:bg-red-100"
          >
            <LogOut className="h-4 w-4" />
            Đăng xuất tài khoản
          </button>
        </div>
      </div>
    </div>
  );
}
