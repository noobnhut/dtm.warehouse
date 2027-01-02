import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  AuditLogItem,
  AuthUserProfile,
  ManagedUserItem,
  UserRole,
} from '../types/models.ts';
import { apiFetch } from '../utils/api.ts';
import { formatDateTime } from '../utils/format.ts';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT, validatePasswordPolicy } from '../utils/passwordPolicy.ts';
import { getInitials } from './ProfileModal.tsx';
import { ReasonConfirmDialog } from './ReasonConfirmDialog.tsx';

interface ManageAccountsTabProps {
  currentUser: AuthUserProfile;
  onNotify: (msg: string) => void;
}

const ACTION_LABELS: Record<string, { label: string; color: string }> = {
  'user.create': { label: 'Tạo tài khoản', color: 'text-[#059669]' },
  'user.update': { label: 'Sửa tài khoản', color: 'text-[#0F766E]' },
  'user.role_change': { label: 'Đổi vai trò', color: 'text-[#D97706]' },
  'user.activate': { label: 'Kích hoạt TK', color: 'text-[#059669]' },
  'user.deactivate': { label: 'Vô hiệu hóa TK', color: 'text-red-600' },
  'user.delete': { label: 'Xóa tài khoản', color: 'text-red-700' },
  'user.password_reset': { label: 'Reset mật khẩu', color: 'text-[#D97706]' },
  'profile.update': { label: 'Đổi tên hiển thị', color: 'text-slate-700' },
  'profile.password_change': { label: 'Tự đổi mật khẩu', color: 'text-[#0F766E]' },
  'auth.login_failed': { label: 'Đăng nhập sai', color: 'text-red-600' },
  'packing.create': { label: 'Tạo đơn gói', color: 'text-[#0F766E]' },
  'packing.update': { label: 'Sửa đơn gói', color: 'text-[#0F766E]' },
  'packing.cancel': { label: 'Hủy đơn gói', color: 'text-red-600' },
  'packing.clear_all': { label: 'Hủy tất cả đơn gói', color: 'text-red-700' },
  'packing.export_csv': { label: 'Xuất CSV đóng gói', color: 'text-[#0F766E]' },
  'clip.create': { label: 'Quay clip hoàn', color: 'text-[#D97706]' },
  'clip.update': { label: 'Sửa clip hoàn', color: 'text-[#D97706]' },
  'clip.download': { label: 'Tải clip hoàn', color: 'text-[#0F766E]' },
  'clip.delete': { label: 'Xóa clip hoàn', color: 'text-red-600' },
  'clip.file_deleted': { label: 'Đã xóa file clip', color: 'text-slate-600' },
  'clip.file_delete_failed': { label: 'Lỗi xóa file clip', color: 'text-red-700' },
  'scan.create': { label: 'Quét mã', color: 'text-[#0F766E]' },
  'scan.update': { label: 'Sửa lượt quét', color: 'text-[#0F766E]' },
  'scan.delete': { label: 'Xóa lượt quét', color: 'text-red-600' },
  'scan.clear_all': { label: 'Xóa lịch sử quét', color: 'text-red-700' },
  'product.create': { label: 'Thêm sản phẩm', color: 'text-[#059669]' },
  'product.update': { label: 'Sửa sản phẩm', color: 'text-[#0F766E]' },
  'product.delete': { label: 'Xóa sản phẩm', color: 'text-red-600' },
  'product.import': { label: 'Nhập Excel SP', color: 'text-[#D97706]' },
};

const AUDIT_PAGE_SIZE = 30;

function formatDetails(details: Record<string, unknown> | null): string {
  if (!details) return '';
  const parts: string[] = [];
  if (details.oldRole && details.newRole) {
    parts.push(`${details.oldRole} → ${details.newRole}`);
  }
  if (details.oldDisplayName && details.newDisplayName) {
    parts.push(`"${details.oldDisplayName}" → "${details.newDisplayName}"`);
  }
  if (details.oldNote !== undefined && details.newNote !== undefined) {
    parts.push(`Ghi chú: "${String(details.oldNote)}" → "${String(details.newNote)}"`);
  }
  if (details.duplicateToday) parts.push('Trùng trong ngày');
  else if (details.duplicateAllTime) parts.push('Trùng mã trước đó');
  if (details.retryAfterSec) parts.push(`Chờ ${String(details.retryAfterSec)}s`);
  if (details.nextWaitSec) parts.push(`Khóa tạm ${String(details.nextWaitSec)}s`);
  if (typeof details.count === 'number') parts.push(`Số lượng: ${details.count}`);
  if (details.ownerUsername) parts.push(`Chủ clip: ${String(details.ownerUsername)}`);
  return parts.join(' · ');
}

export function ManageAccountsTab({ currentUser, onNotify }: ManageAccountsTabProps) {
  const [subTab, setSubTab] = useState<'users' | 'audit'>('users');

  // Users state
  const [users, setUsers] = useState<ManagedUserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState('');

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('nhân viên');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit modal
  const [editingUser, setEditingUser] = useState<ManagedUserItem | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('nhân viên');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<ManagedUserItem | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetReason, setResetReason] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetting, setResetting] = useState(false);

  // Toggle active / delete dialogs
  const [toggleTarget, setToggleTarget] = useState<ManagedUserItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ManagedUserItem | null>(null);

  // Audit log state
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(0);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditDebouncedQuery, setAuditDebouncedQuery] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError('');
    try {
      const res = await apiFetch('/api/users');
      const data = (await res.json()) as ManagedUserItem[] | { error?: string };
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || 'Không thể tải danh sách tài khoản.');
      }
      setUsers(data as ManagedUserItem[]);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Lỗi tải danh sách tài khoản.');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const params = new URLSearchParams();
      if (auditDebouncedQuery) params.set('q', auditDebouncedQuery);
      if (auditAction) params.set('action', auditAction);
      params.set('limit', String(AUDIT_PAGE_SIZE));
      params.set('offset', String(auditPage * AUDIT_PAGE_SIZE));

      const res = await apiFetch(`/api/audit-logs?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as { items: AuditLogItem[]; total: number };
      setAuditItems(data.items ?? []);
      setAuditTotal(data.total ?? 0);
    } finally {
      setAuditLoading(false);
    }
  }, [auditDebouncedQuery, auditAction, auditPage]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setAuditDebouncedQuery(auditQuery.trim());
      setAuditPage(0);
    }, 250);
    return () => window.clearTimeout(id);
  }, [auditQuery]);

  useEffect(() => {
    if (subTab === 'audit') {
      void loadAudit();
    }
  }, [subTab, loadAudit]);

  const activeCount = users.filter((u) => u.isActive).length;
  const inactiveCount = users.length - activeCount;
  const activeManagerCount = users.filter((u) => u.isActive && u.role === 'quản lý').length;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    const pwCheck = validatePasswordPolicy(newPassword, newUsername);
    if (!pwCheck.ok) {
      setCreateError(pwCheck.error);
      return;
    }
    setCreating(true);
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername.trim().toLowerCase(),
          displayName: newDisplayName.trim(),
          password: newPassword,
          role: newRole,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ManagedUserItem & { error?: string };
      if (!res.ok) {
        setCreateError(data.error || 'Không thể tạo tài khoản.');
        return;
      }
      setCreateOpen(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('nhân viên');
      onNotify(`Đã tạo tài khoản ${data.username} (bắt buộc đổi mật khẩu khi đăng nhập).`);
      await loadUsers();
    } catch {
      setCreateError('Không kết nối được máy chủ.');
    } finally {
      setCreating(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditError('');
    setSavingEdit(true);
    try {
      const res = await apiFetch(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editDisplayName.trim(),
          role: editRole,
          reason: editReason.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ManagedUserItem & { error?: string };
      if (!res.ok) {
        setEditError(data.error || 'Không thể cập nhật tài khoản.');
        return;
      }
      setEditingUser(null);
      onNotify(`Đã cập nhật tài khoản ${data.username}.`);
      await loadUsers();
    } catch {
      setEditError('Không kết nối được máy chủ.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError('');
    const pwCheck = validatePasswordPolicy(resetPassword, resetTarget.username);
    if (!pwCheck.ok) {
      setResetError(pwCheck.error);
      return;
    }
    setResetting(true);
    try {
      const res = await apiFetch(`/api/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newPassword: resetPassword,
          reason: resetReason.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setResetError(data.error || 'Không thể đặt lại mật khẩu.');
        return;
      }
      const targetName = resetTarget.username;
      setResetTarget(null);
      setResetPassword('');
      setResetReason('');
      onNotify(`Đã đặt lại mật khẩu cho ${targetName}. Phiên cũ đã được thu hồi.`);
      await loadUsers();
    } catch {
      setResetError('Không kết nối được máy chủ.');
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmToggle = async (reason: string) => {
    if (!toggleTarget) return;
    const nextActive = !toggleTarget.isActive;
    const target = toggleTarget;
    setToggleTarget(null);
    try {
      const res = await apiFetch(`/api/users/${target.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextActive, reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Không thể cập nhật trạng thái tài khoản.');
        return;
      }
      onNotify(
        nextActive
          ? `Đã kích hoạt lại tài khoản ${target.username}.`
          : `Đã vô hiệu hóa ${target.username} và thu hồi toàn bộ phiên đăng nhập.`
      );
      await loadUsers();
    } catch {
      onNotify('Không kết nối được máy chủ.');
    }
  };

  const handleConfirmDelete = async (reason: string) => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      const res = await apiFetch(`/api/users/${target.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Không thể xóa tài khoản.');
        return;
      }
      onNotify(`Đã xóa tài khoản ${target.username}.`);
      await loadUsers();
    } catch {
      onNotify('Không kết nối được máy chủ.');
    }
  };

  const totalAuditPages = Math.max(1, Math.ceil(auditTotal / AUDIT_PAGE_SIZE));

  return (
    <div className="space-y-4">
      {/* Switch between Accounts & Audit Log */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200/70">
          <button
            type="button"
            onClick={() => setSubTab('users')}
            className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-semibold transition whitespace-nowrap ${
              subTab === 'users' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="h-4 w-4" />
            Tài khoản ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-semibold transition whitespace-nowrap ${
              subTab === 'audit' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScrollText className="h-4 w-4" />
            Nhật ký kiểm tra
          </button>
        </div>

        {subTab === 'users' && (
          <button
            type="button"
            onClick={() => {
              setCreateError('');
              setCreateOpen(true);
            }}
            className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Tạo tài khoản
          </button>
        )}
      </div>

      {subTab === 'users' ? (
        <>
          {/* Summary strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Tổng tài khoản</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {users.length}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Đang hoạt động</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#059669]">
                {activeCount}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Ngưng hoạt động</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-600">
                {inactiveCount}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Quản lý hoạt động</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#D97706]">
                {activeManagerCount}
              </p>
            </div>
          </div>

          {usersError && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {usersError}
            </div>
          )}

          {/* Account list */}
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
            <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
              Ưu tiên <strong>vô hiệu hóa</strong> khi nhân viên nghỉ việc để giữ nguyên lịch sử đơn và clip. Chỉ xóa khi tài khoản tạo nhầm và chưa có dữ liệu liên quan.
            </div>

            {usersLoading ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Đang tải danh sách tài khoản...
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const isLastManager =
                    u.isActive && u.role === 'quản lý' && activeManagerCount <= 1;
                  const canHardDelete = !isSelf && !isLastManager && u.relatedCount === 0;
                  const canDeactivate = !isSelf && !isLastManager;

                  return (
                    <li
                      key={u.id}
                      className={`flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between ${
                        u.isActive ? '' : 'bg-slate-50/70 opacity-80'
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white ${
                            !u.isActive
                              ? 'bg-slate-400'
                              : u.role === 'quản lý'
                                ? 'bg-[#D97706]'
                                : 'bg-[#0F766E]'
                          }`}
                        >
                          {getInitials(u.displayName)}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-bold text-slate-900">
                              {u.displayName}
                            </span>
                            {isSelf && (
                              <span className="text-[11px] font-medium text-slate-400">(Bạn)</span>
                            )}
                            <span
                              className={`text-xs font-semibold ${
                                u.role === 'quản lý' ? 'text-[#D97706]' : 'text-[#0F766E]'
                              }`}
                            >
                              {u.role === 'quản lý' ? 'Quản lý' : 'Nhân viên'}
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                u.isActive ? 'text-[#059669]' : 'text-red-600'
                              }`}
                            >
                              · {u.isActive ? 'Hoạt động' : 'Ngưng hoạt động'}
                            </span>
                          </div>

                          <p className="font-mono text-xs text-slate-500">
                            {u.username}
                            {u.mustChangePassword ? ' · Chờ đổi mật khẩu' : ''}
                          </p>

                          <p className="text-[11px] text-slate-500">
                            {u.relatedCount > 0
                              ? `${u.relatedCount} bản ghi liên quan`
                              : 'Chưa có dữ liệu'}
                            {u.createdByName ? ` · Tạo bởi: ${u.createdByName}` : ''}
                            {u.updatedByName ? ` · Sửa bởi: ${u.updatedByName}` : ''}
                            {u.updatedAt ? ` (${formatDateTime(u.updatedAt)})` : ''}
                          </p>
                          {u.lastLoginAt && (
                            <p className="text-[11px] text-slate-400">
                              Đăng nhập gần nhất: {formatDateTime(u.lastLoginAt)}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUser(u);
                            setEditDisplayName(u.displayName);
                            setEditRole(u.role);
                            setEditReason('');
                            setEditError('');
                          }}
                          className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Sửa / Quyền
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPassword('');
                            setResetReason('');
                            setResetError('');
                          }}
                          className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-[#B45309] hover:bg-amber-100 whitespace-nowrap"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Reset MK
                        </button>

                        <button
                          type="button"
                          disabled={u.isActive && !canDeactivate}
                          onClick={() => setToggleTarget(u)}
                          title={
                            u.isActive && !canDeactivate
                              ? 'Không thể tự vô hiệu hóa hoặc tắt quản lý cuối cùng'
                              : undefined
                          }
                          className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition disabled:opacity-40 whitespace-nowrap ${
                            u.isActive
                              ? 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                              : 'border border-emerald-200 bg-emerald-50 text-[#059669] hover:bg-emerald-100'
                          }`}
                        >
                          {u.isActive ? (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              Vô hiệu hóa
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              Kích hoạt
                            </>
                          )}
                        </button>

                        {canHardDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                            title="Xóa tài khoản tạo nhầm (chưa có dữ liệu)"
                            aria-label={`Xóa tài khoản ${u.username}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : (
        /* Audit Log Panel */
        <div className="space-y-3">
          <div className="flex flex-col gap-2.5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Tìm theo tài khoản, mã đơn, lý do..."
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={auditAction}
              onChange={(e) => {
                setAuditAction(e.target.value);
                setAuditPage(0);
              }}
              aria-label="Lọc hành động"
              className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F766E] focus:bg-white focus:outline-none"
            >
              <option value="">Tất cả thao tác</option>
              <option value="auth.login_failed">Đăng nhập thất bại</option>
              <option value="clip.delete">Xóa clip hoàn</option>
              <option value="clip.download">Tải clip hoàn</option>
              <option value="clip.create">Quay clip hoàn</option>
              <option value="packing.export_csv">Xuất CSV đóng gói</option>
              <option value="packing.cancel">Hủy đơn đóng gói</option>
              <option value="packing.update">Sửa đơn đóng gói</option>
              <option value="packing.create">Tạo đơn đóng gói</option>
              <option value="product.import">Nhập Excel sản phẩm</option>
              <option value="user.create">Tạo tài khoản</option>
              <option value="user.deactivate">Vô hiệu hóa TK</option>
              <option value="user.activate">Kích hoạt TK</option>
              <option value="user.role_change">Đổi vai trò</option>
              <option value="user.password_reset">Reset mật khẩu</option>
              <option value="user.delete">Xóa tài khoản</option>
            </select>

            <button
              type="button"
              onClick={() => void loadAudit()}
              className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-4 w-4 ${auditLoading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
            {auditLoading && auditItems.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">Đang tải nhật ký...</div>
            ) : auditItems.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Chưa có bản ghi nhật ký phù hợp.
              </div>
            ) : (
              <>
                <ul className="divide-y divide-slate-100">
                  {auditItems.map((log) => {
                    const meta = ACTION_LABELS[log.action] ?? {
                      label: log.action,
                      color: 'text-slate-700',
                    };
                    const detailText = formatDetails(log.details);
                    return (
                      <li key={log.id} className="space-y-1 px-4 py-3 text-xs">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className={`font-semibold ${meta.color}`}>{meta.label}</span>
                            {log.entityCode && (
                              <span className="font-mono font-bold text-slate-900">
                                {log.entityCode}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-slate-400">
                            {formatDateTime(log.createdAt)}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          Người thực hiện:{' '}
                          <strong className="text-slate-800">
                            {log.actorDisplayName || log.actorUsername || '—'}
                          </strong>
                          {log.actorUsername ? (
                            <span className="font-mono text-slate-400"> ({log.actorUsername})</span>
                          ) : null}
                          {log.ipAddress ? (
                            <span className="font-mono text-slate-400"> · IP {log.ipAddress}</span>
                          ) : null}
                        </p>
                        {log.reason && (
                          <p className="text-slate-700">
                            Lý do: <span className="italic">{log.reason}</span>
                          </p>
                        )}
                        {detailText && <p className="text-slate-500">{detailText}</p>}
                      </li>
                    );
                  })}
                </ul>

                {auditTotal > AUDIT_PAGE_SIZE && (
                  <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
                    <span className="tabular-nums">
                      Hiển thị {auditPage * AUDIT_PAGE_SIZE + 1}–
                      {Math.min((auditPage + 1) * AUDIT_PAGE_SIZE, auditTotal)} / {auditTotal}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={auditPage === 0}
                        onClick={() => setAuditPage((p) => Math.max(0, p - 1))}
                        className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 font-semibold disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Trước
                      </button>
                      <span className="px-2 font-mono tabular-nums">
                        {auditPage + 1} / {totalAuditPages}
                      </span>
                      <button
                        type="button"
                        disabled={auditPage + 1 >= totalAuditPages}
                        onClick={() => setAuditPage((p) => Math.min(totalAuditPages - 1, p + 1))}
                        className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 font-semibold disabled:opacity-40"
                      >
                        Sau
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Create User Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => !creating && setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#0F766E]" />
                <h3 className="text-base font-bold text-slate-900">Tạo tài khoản mới</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Tên hiển thị</label>
              <input
                type="text"
                required
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="VD: Minh Kho"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Tên đăng nhập{' '}
                <span className="font-normal text-slate-400">(không dấu, không khoảng trắng)</span>
              </label>
              <input
                type="text"
                required
                autoCapitalize="none"
                spellCheck={false}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="VD: dustyman.minh hoặc email"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Chữ thường không dấu (a-z), số (0-9), dấu <span className="font-mono">. _ -</span> (2–50 ký tự) hoặc email hợp lệ.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Mật khẩu khởi tạo <span className="font-normal text-slate-400">(8+ ký tự, gồm chữ &amp; số)</span>
              </label>
              <input
                type="password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nhập mật khẩu tạm..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {PASSWORD_POLICY_HINT} Nhân viên sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu tiên.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Vai trò</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              >
                <option value="nhân viên">Nhân viên</option>
                <option value="quản lý">Quản lý</option>
              </select>
            </div>

            {createError && (
              <div className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700 ring-1 ring-red-200">
                {createError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={creating}
                onClick={() => setCreateOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creating}
                className="min-h-[42px] rounded-xl bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:opacity-60"
              >
                {creating ? 'Đang tạo...' : 'Tạo tài khoản'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit User & Role Modal */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => !savingEdit && setEditingUser(null)}
        >
          <form
            onSubmit={handleEditSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Chỉnh sửa &amp; Phân quyền</h3>
                <p className="font-mono text-xs text-slate-500">{editingUser.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Tên hiển thị</label>
              <input
                type="text"
                required
                value={editDisplayName}
                onChange={(e) => setEditDisplayName(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Vai trò</label>
              <select
                value={editRole}
                disabled={editingUser.id === currentUser.id}
                onChange={(e) => setEditRole(e.target.value as UserRole)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm disabled:opacity-60 focus:border-[#0F766E] focus:bg-white focus:outline-none"
              >
                <option value="nhân viên">Nhân viên</option>
                <option value="quản lý">Quản lý</option>
              </select>
              {editingUser.id === currentUser.id && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Không thể tự hạ quyền của chính mình.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Lý do thay đổi <span className="font-normal text-slate-400">(tùy chọn)</span>
              </label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="VD: Phân công phụ trách ca tối..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            {editError && (
              <div className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700 ring-1 ring-red-200">
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingUser(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="min-h-[42px] rounded-xl bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:opacity-60"
              >
                {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => !resetting && setResetTarget(null)}
        >
          <form
            onSubmit={handleResetSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Đặt lại mật khẩu</h3>
                <p className="font-mono text-xs text-slate-500">{resetTarget.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Mật khẩu tạm mới</label>
              <input
                type="password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="8+ ký tự, gồm chữ và số..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {PASSWORD_POLICY_HINT} Toàn bộ phiên cũ sẽ bị thu hồi và nhân viên phải đổi mật khẩu khi đăng nhập lại.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Lý do <span className="font-normal text-slate-400">(tùy chọn)</span>
              </label>
              <input
                type="text"
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="VD: Nhân viên quên mật khẩu..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            {resetError && (
              <div className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700 ring-1 ring-red-200">
                {resetError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetTarget(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="min-h-[42px] rounded-xl bg-[#D97706] px-5 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-60"
              >
                {resetting ? 'Đang xử lý...' : 'Reset mật khẩu'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activate / Deactivate confirmation with reason */}
      <ReasonConfirmDialog
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.isActive
            ? `Vô hiệu hóa tài khoản ${toggleTarget.username}?`
            : `Kích hoạt lại tài khoản ${toggleTarget?.username ?? ''}?`
        }
        message={
          toggleTarget?.isActive
            ? 'Tài khoản sẽ bị đăng xuất khỏi mọi thiết bị và không thể đăng nhập mới. Toàn bộ lịch sử đơn và clip vẫn được giữ nguyên.'
            : 'Tài khoản sẽ có thể đăng nhập và làm việc trở lại.'
        }
        confirmLabel={toggleTarget?.isActive ? 'Vô hiệu hóa' : 'Kích hoạt'}
        reasonPlaceholder={
          toggleTarget?.isActive
            ? 'VD: Nhân viên nghỉ việc từ ngày...'
            : 'VD: Nhân viên quay lại làm việc...'
        }
        destructive={Boolean(toggleTarget?.isActive)}
        onCancel={() => setToggleTarget(null)}
        onConfirm={handleConfirmToggle}
      />

      {/* Hard delete confirmation (only mistaken accounts with zero data) */}
      <ReasonConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Xóa tài khoản ${deleteTarget?.username ?? ''}?`}
        message="Chỉ nên xóa tài khoản tạo nhầm chưa có dữ liệu liên quan. Thao tác này không thể hoàn tác."
        confirmLabel="Xóa tài khoản"
        reasonPlaceholder="VD: Tạo nhầm tên đăng nhập..."
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
