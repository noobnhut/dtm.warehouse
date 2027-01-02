import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Film,
  History,
  Info,
  PackageCheck,
  ScanLine,
  Search,
  Users,
  Video,
} from 'lucide-react';
import type {
  AppSettings,
  AppTab,
  AuthUserProfile,
  ScanRecord,
  ShareQueueItem,
} from './types/models.ts';
import { clearLocalUserData, ensureDexieOwner } from './db/database.ts';
import { apiFetch, setUnauthorizedHandler } from './utils/api.ts';
import { applyOrderTemplate } from './utils/format.ts';
import { loadSettings, saveSettings } from './utils/settings.ts';
import { syncAllWithServer } from './utils/sync.ts';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ProfileModal, getInitials } from './components/ProfileModal.tsx';
import { ScanTab } from './components/ScanTab.tsx';

// Code-split heavier tabs & modals so initial startup & Scan tab load significantly faster
const PackingTab = lazy(() => import('./components/PackingTab.tsx').then((m) => ({ default: m.PackingTab })));
const ReturnVideoTab = lazy(() => import('./components/ReturnVideoTab.tsx').then((m) => ({ default: m.ReturnVideoTab })));
const VideosTab = lazy(() => import('./components/VideosTab.tsx').then((m) => ({ default: m.VideosTab })));
const FindProductTab = lazy(() => import('./components/FindProductTab.tsx').then((m) => ({ default: m.FindProductTab })));
const ManageProductsTab = lazy(() => import('./components/ManageProductsTab.tsx').then((m) => ({ default: m.ManageProductsTab })));
const ManageAccountsTab = lazy(() => import('./components/ManageAccountsTab.tsx').then((m) => ({ default: m.ManageAccountsTab })));
const HistorySettingsTab = lazy(() => import('./components/HistorySettingsTab.tsx').then((m) => ({ default: m.HistorySettingsTab })));
const TwoTapShareModal = lazy(() => import('./components/TwoTapShareModal.tsx').then((m) => ({ default: m.TwoTapShareModal })));
const VideoPlayerModal = lazy(() => import('./components/VideoPlayerModal.tsx').then((m) => ({ default: m.VideoPlayerModal })));

type ToastTone = 'info' | 'success' | 'warning' | 'error';

type NavItem = { id: AppTab; label: string; mobileLabel?: string; title: string; icon: typeof ScanLine; managerOnly?: boolean };

const BASE_NAV_ITEMS: NavItem[] = [
  { id: 'scan', label: 'Quét mã', mobileLabel: 'Quét', title: 'Quét mã vận đơn', icon: ScanLine },
  { id: 'packing', label: 'Đóng gói', title: 'Đóng gói đơn hàng', icon: PackageCheck },
  { id: 'return', label: 'Quay hoàn', mobileLabel: 'Hoàn', title: 'Quay video mở hàng hoàn', icon: Video },
  { id: 'videos', label: 'Video', title: 'Thư viện video hoàn', icon: Film },
  { id: 'find', label: 'Tìm hàng', mobileLabel: 'Tìm', title: 'Tìm hàng & Vị trí kệ', icon: Search },
  { id: 'history', label: 'Lịch sử', title: 'Lịch sử & Cài đặt', icon: History },
];

const MANAGER_NAV_ITEMS: NavItem[] = [
  {
    id: 'manage-products',
    label: 'Quản lý SP',
    mobileLabel: 'QL SP',
    title: 'Quản lý sản phẩm',
    icon: Boxes,
    managerOnly: true,
  },
  {
    id: 'manage-accounts',
    label: 'Quản lý TK',
    mobileLabel: 'QL TK',
    title: 'Quản lý tài khoản & Nhật ký',
    icon: Users,
    managerOnly: true,
  },
];

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUserProfile | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('scan');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  // Cross-tab prefill codes carried from Tab 1 / Tab 5 shortcuts
  const [packingPrefill, setPackingPrefill] = useState('');
  const [returnPrefill, setReturnPrefill] = useState('');

  // Shared modals
  const [previewRecord, setPreviewRecord] = useState<ScanRecord | null>(null);
  const [shareQueue, setShareQueue] = useState<ShareQueueItem[]>([]);
  const [shareCombined, setShareCombined] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<{ msg: string; tone: ToastTone } | null>(null);

  const notify = useCallback((msg: string, tone: ToastTone = 'info') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.tone === 'success' || toast.tone === 'error' ? 3600 : 2800;
    const id = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Register global 401 handler so expired/revoked sessions clear local data and return to Login
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void clearLocalUserData();
      setCurrentUser(null);
      setProfileOpen(false);
      setPreviewRecord(null);
      setShareOpen(false);
      setActiveTab('scan');
      notify('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    });
    return () => setUnauthorizedHandler(null);
  }, [notify]);

  // Check current session cookie on startup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (!cancelled && res.ok) {
          const user = (await res.json()) as Partial<AuthUserProfile> & { user?: AuthUserProfile };
          const normalized = user?.id ? (user as AuthUserProfile) : user?.user?.id ? user.user : null;
          if (normalized && normalized.displayName) {
            await ensureDexieOwner(normalized.id);
            setCurrentUser(normalized);
            setAvatarFailed(false);
          } else {
            await clearLocalUserData();
          }
        } else if (!cancelled) {
          await clearLocalUserData();
        }
      } catch {
        // Offline or unreachable — show login
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Defer initial background sync slightly so first paint stays snappy
  useEffect(() => {
    if (!currentUser) return;
    const timer = window.setTimeout(() => {
      void ensureDexieOwner(currentUser.id).then(() => syncAllWithServer());
    }, 120);
    const onOnline = () => {
      void ensureDexieOwner(currentUser.id).then(() => syncAllWithServer());
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [currentUser]);

  // Reset avatar fallback whenever URL changes
  useEffect(() => {
    setAvatarFailed(false);
  }, [currentUser?.avatarUrl]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network error on logout
    }
    await clearLocalUserData();
    setCurrentUser(null);
    setProfileOpen(false);
    setPreviewRecord(null);
    setShareOpen(false);
    setActiveTab('scan');
    notify('Đã đăng xuất và xóa dữ liệu tạm trên thiết bị.');
  }, [notify]);

  const handleJumpToPacking = useCallback((code: string) => {
    setPackingPrefill(code);
    setActiveTab('packing');
  }, []);

  const handleJumpToReturn = useCallback((code: string) => {
    setReturnPrefill(code);
    setActiveTab('return');
  }, []);

  const openTwoTapForRecords = useCallback(
    (records: ScanRecord[], combinedMode: boolean) => {
      const items: ShareQueueItem[] = records
        .filter((r) => {
          const hasFile = Boolean(r.hasServerVideo && r.serverId);
          if (!hasFile) return false;
          if (typeof r.canAccessVideo === 'boolean') return r.canAccessVideo;
          return true;
        })
        .map((r) => ({
          scanId: r.id,
          serverId: r.serverId,
          code: r.code,
          displayName: r.videoDisplayName || `HOAN_${r.code}.mp4`,
          videoUrl: r.videoUrl || `/api/scans/${r.serverId}/video?download=1`,
          mimeType: r.videoMimeType || 'video/mp4',
          message: applyOrderTemplate(settings.unboxingTemplate, r.code),
          sharedTarget: r.sharedTarget || '',
        }));

      if (items.length === 0) {
        notify('Không có tệp video khả dụng hoặc bạn không có quyền truy cập.', 'warning');
        return;
      }

      setShareQueue(items);
      setShareCombined(combinedMode);
      setShareOpen(true);
    },
    [settings.unboxingTemplate, notify]
  );

  if (authChecking) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#F4F7F6] text-slate-600">
        <img src="/icon.svg" alt="Quét Đơn" className="h-12 w-12 rounded-2xl" />
        <p className="text-sm font-medium">Đang kiểm tra phiên đăng nhập...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <LoginScreen
          onLoginSuccess={(user) => {
            void ensureDexieOwner(user.id).then(() => {
              setCurrentUser(user);
              setAvatarFailed(false);
              updateSettings({ lastSelectedPacker: user.displayName });
              notify(`Xin chào ${user.displayName}!`);
            });
          }}
        />
        {toast && (
          <div
            role="status"
            className="fixed bottom-6 left-1/2 z-50 w-max max-w-[92vw] -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-center text-xs font-medium text-white shadow-xl"
          >
            {toast.msg}
          </div>
        )}
      </>
    );
  }

  const isManager = currentUser.role === 'quản lý';
  const visibleNavItems = isManager ? [...BASE_NAV_ITEMS, ...MANAGER_NAV_ITEMS] : BASE_NAV_ITEMS;
  const effectiveTab: AppTab =
    !isManager && (activeTab === 'manage-products' || activeTab === 'manage-accounts')
      ? 'scan'
      : activeTab;
  const currentNav = visibleNavItems.find((n) => n.id === effectiveTab) ?? BASE_NAV_ITEMS[0];
  const showAvatarImg = Boolean(currentUser.avatarUrl) && !avatarFailed;
  const forcePassword = currentUser.mustChangePassword;

  return (
    <div className="min-h-dvh bg-[#F4F7F6] text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#0F766E] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Bỏ qua tới nội dung chính
      </a>
      {/* Desktop Left Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200/80 bg-white lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-100 px-5">
          <img
            src="/icon.svg"
            alt="Biểu tượng Quét Đơn"
            width={36}
            height={36}
            decoding="async"
            className="h-9 w-9 shrink-0 rounded-xl"
          />
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Quét Đơn
          </span>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Điều hướng chính">
          {BASE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.id;
            const accentClass =
              active && (item.id === 'return' || item.id === 'videos')
                ? 'bg-amber-50 text-[#D97706]'
                : active
                  ? 'bg-teal-50 text-[#0F766E]'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900';

            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition whitespace-nowrap ${accentClass}`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {item.label}
              </button>
            );
          })}

          {isManager && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="mb-1.5 px-3.5 text-[11px] font-semibold uppercase tracking-wide text-[#D97706]">
                Quản lý
              </p>
              {MANAGER_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = effectiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition whitespace-nowrap ${
                      active
                        ? 'bg-amber-50 text-[#B45309]'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        <div className="space-y-3 border-t border-slate-100 p-4">
          {/* User profile button */}
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 rounded-xl bg-slate-50 px-3 py-2 text-left transition hover:bg-slate-100"
          >
            {showAvatarImg ? (
              <img
                src={currentUser.avatarUrl!}
                alt={currentUser.displayName}
                width={36}
                height={36}
                decoding="async"
                onError={() => setAvatarFailed(true)}
                className="h-9 w-9 shrink-0 rounded-xl object-cover"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-xs font-bold text-[#0F766E]">
                {getInitials(currentUser.displayName)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900">
                {currentUser.displayName}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                <span
                  className={
                    currentUser.role === 'quản lý'
                      ? 'font-semibold text-[#D97706]'
                      : 'font-medium text-[#0F766E]'
                  }
                >
                  {currentUser.role === 'quản lý' ? 'Quản lý' : 'Nhân viên'}
                </span>
                {' · '}
                <span className="font-mono">{currentUser.username}</span>
              </p>
            </div>
          </button>

          <PWAInstallButton variant="full" />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="lg:pl-64">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md lg:h-16 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="Quét Đơn"
              width={28}
              height={28}
              decoding="async"
              className="h-7 w-7 shrink-0 rounded-lg lg:hidden"
            />
            <h1 className="truncate text-base font-bold tracking-tight text-slate-900 lg:text-lg">
              {currentNav.title}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-teal-50 text-xs font-bold text-[#0F766E] ring-1 ring-teal-200/70"
              aria-label="Mở hồ sơ tài khoản"
            >
              {showAvatarImg ? (
                <img
                  src={currentUser.avatarUrl!}
                  alt={currentUser.displayName}
                  width={36}
                  height={36}
                  decoding="async"
                  onError={() => setAvatarFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                getInitials(currentUser.displayName)
              )}
            </button>
          </div>
        </header>

        {/* Scrollable page body with bottom padding for mobile tab bar */}
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-24 pt-5 outline-none lg:px-8 lg:pb-10 lg:pt-6">
          <Suspense
            fallback={
              <div className="flex min-h-[240px] items-center justify-center rounded-2xl bg-white/70 text-sm font-medium text-slate-500">
                Đang tải...
              </div>
            }
          >
            {effectiveTab === 'scan' && (
              <ScanTab
                settings={settings}
                onJumpToPacking={handleJumpToPacking}
                onJumpToReturn={handleJumpToReturn}
                onNotify={notify}
              />
            )}

            {effectiveTab === 'packing' && (
              <PackingTab
                settings={settings}
                currentUser={currentUser}
                prefillCode={packingPrefill}
                onPrefillConsumed={() => setPackingPrefill('')}
                onNotify={notify}
              />
            )}

            {effectiveTab === 'return' && (
              <ReturnVideoTab
                settings={settings}
                prefillCode={returnPrefill}
                onPrefillConsumed={() => setReturnPrefill('')}
                onPreviewVideo={(rec) => setPreviewRecord(rec)}
                onOpenTwoTapShare={(rec) => openTwoTapForRecords([rec], false)}
                onNotify={notify}
              />
            )}

            {effectiveTab === 'videos' && (
              <VideosTab
                currentUser={currentUser}
                onPreviewVideo={(rec) => setPreviewRecord(rec)}
                onStartShareQueue={openTwoTapForRecords}
                onNotify={notify}
              />
            )}

            {effectiveTab === 'find' && (
              <FindProductTab
                isManager={isManager}
                onOpenManageProducts={isManager ? () => setActiveTab('manage-products') : undefined}
                onNotify={notify}
              />
            )}

            {effectiveTab === 'manage-products' && isManager && (
              <ManageProductsTab onNotify={notify} />
            )}

            {effectiveTab === 'manage-accounts' && isManager && (
              <ManageAccountsTab currentUser={currentUser} onNotify={notify} />
            )}

            {effectiveTab === 'history' && (
              <HistorySettingsTab
                settings={settings}
                currentUser={currentUser}
                isManager={isManager}
                onUpdateSettings={updateSettings}
                onPreviewVideo={(rec) => setPreviewRecord(rec)}
                onShareVideo={(rec) => openTwoTapForRecords([rec], false)}
                onJumpToReturn={handleJumpToReturn}
                onNotify={notify}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Fixed Bottom Navigation Bar (Mobile) */}
      <nav
        aria-label="Điều hướng di động"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/80 bg-white/95 backdrop-blur-md pb-safe lg:hidden"
      >
        <div
          className={
            isManager
              ? 'flex h-16 items-center overflow-x-auto px-1'
              : 'grid h-16 grid-cols-6 items-center'
          }
        >
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.id;
            const activeText =
              item.id === 'return' ||
              item.id === 'videos' ||
              item.id === 'manage-products' ||
              item.id === 'manage-accounts'
                ? 'text-[#D97706]'
                : 'text-[#0F766E]';
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 transition ${
                  isManager ? 'min-w-[60px] shrink-0 flex-1' : ''
                } ${active ? activeText : 'text-slate-500'}`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 2} />
                <span className="max-w-full whitespace-nowrap text-[10px] font-semibold tracking-tight">
                  {isManager && item.mobileLabel ? item.mobileLabel : item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals & Overlays */}
      <ProfileModal
        open={profileOpen || forcePassword}
        user={currentUser}
        forcePasswordChange={forcePassword}
        onClose={() => setProfileOpen(false)}
        onUserUpdated={(updated) => {
          setCurrentUser(updated);
          updateSettings({ lastSelectedPacker: updated.displayName });
        }}
        onLogout={() => void handleLogout()}
        onNotify={notify}
      />

      <Suspense fallback={null}>
        {previewRecord && (
          <VideoPlayerModal
            record={previewRecord}
            isManager={isManager}
            currentUserId={currentUser.id}
            onClose={() => setPreviewRecord(null)}
            onShare={(rec) => openTwoTapForRecords([rec], false)}
            onNotify={notify}
          />
        )}

        {shareOpen && (
          <TwoTapShareModal
            open={shareOpen}
            items={shareQueue}
            combinedMode={shareCombined}
            onClose={() => setShareOpen(false)}
            onNotify={notify}
          />
        )}
      </Suspense>

      <OfflineIndicator />

      {/* High-contrast Toast Notification Banner */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 left-1/2 z-50 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-2.5 text-left text-xs font-semibold text-white shadow-xl lg:bottom-6 ${
            toast.tone === 'success'
              ? 'bg-[#059669]'
              : toast.tone === 'error'
                ? 'bg-red-600'
                : toast.tone === 'warning'
                  ? 'bg-[#D97706]'
                  : 'bg-slate-900'
          }`}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : toast.tone === 'error' || toast.tone === 'warning' ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <Info className="h-4 w-4 shrink-0" />
          )}
          <span className="leading-snug">{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
