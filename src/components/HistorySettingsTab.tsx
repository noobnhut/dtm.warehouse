import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Copy,
  Database,
  Download,
  ExternalLink,
  History,
  Play,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Trash2,
  Video,
} from 'lucide-react';
import { db, getStorageEstimate } from '../db/database.ts';
import type { AppSettings, AuthUserProfile, ScanRecord, VideoQuality } from '../types/models.ts';
import {
  applyOrderTemplate,
  downloadBlob,
  formatBytes,
  formatDateTime,
  formatDuration,
  getSafeExternalUrl,
  startOfTodayMs,
} from '../utils/format.ts';
import { copyToClipboard, sharePlainText } from '../utils/feedback.ts';
import { apiFetch } from '../utils/api.ts';
import { clearAllHistory, deleteScanRecord, syncAllWithServer } from '../utils/sync.ts';
import { ReasonConfirmDialog } from './ReasonConfirmDialog.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface HistorySettingsTabProps {
  settings: AppSettings;
  currentUser: AuthUserProfile;
  isManager: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPreviewVideo: (record: ScanRecord) => void;
  onShareVideo: (record: ScanRecord) => void;
  onJumpToReturn: (code: string) => void;
  onNotify: (msg: string) => void;
}

export function HistorySettingsTab({
  settings,
  currentUser,
  isManager,
  onUpdateSettings,
  onPreviewVideo,
  onShareVideo,
  onJumpToReturn,
  onNotify,
}: HistorySettingsTabProps) {
  const [subTab, setSubTab] = useState<'history' | 'settings'>('history');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'QUICK_SHARE' | 'UNBOXING_RETURN'>('ALL');
  const [storage, setStorage] = useState<{ usageBytes: number; quotaBytes: number }>({
    usageBytes: 0,
    quotaBytes: 0,
  });
  const [syncing, setSyncing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ScanRecord | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const allScans = useLiveQuery(
    () => db.scanRecords.orderBy('createdAt').reverse().toArray(),
    [],
    []
  );

  const unsyncedCount = useLiveQuery(async () => {
    const [p, s] = await Promise.all([
      db.packingRecords.where('synced').equals(0).count(),
      db.scanRecords.where('synced').equals(0).count(),
    ]);
    return p + s;
  }, [], 0);

  useEffect(() => {
    void getStorageEstimate().then(setStorage);
  }, [allScans.length, subTab]);

  const todayStart = startOfTodayMs();
  const scansTodayCount = useMemo(
    () => allScans.filter((r) => r.mode === 'QUICK_SHARE' && r.createdAt >= todayStart).length,
    [allScans, todayStart]
  );
  const videosTotalCount = useMemo(
    () => allScans.filter((r) => r.mode === 'UNBOXING_RETURN').length,
    [allScans]
  );

  const filteredScans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allScans.filter((r) => {
      if (filterMode !== 'ALL' && r.mode !== filterMode) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q) ||
        (r.videoDisplayName ?? '').toLowerCase().includes(q)
      );
    });
  }, [allScans, filterMode, search]);

  const handleExportPackingCsv = async () => {
    if (!isManager) {
      onNotify('Chỉ quản lý mới có quyền xuất CSV đóng gói.');
      return;
    }
    if (!navigator.onLine) {
      onNotify('Cần kết nối mạng để xuất CSV và ghi nhật ký trên máy chủ.');
      return;
    }
    try {
      const res = await apiFetch('/api/packing/export.csv');
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        onNotify(err.error || 'Không thể xuất CSV đóng gói.');
        return;
      }
      const blob = await res.blob();
      const today = new Date();
      const stamp = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
      downloadBlob(blob, `lich_su_dong_goi_${stamp}.csv`);
      onNotify('Đã xuất file CSV lịch sử đóng gói.');
    } catch {
      onNotify('Không kết nối được máy chủ để xuất CSV.');
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await syncAllWithServer();
      if (res.ok) {
        onNotify(`Đồng bộ xong: gửi ${res.pushed} mục, nhận ${res.pulled} mục.`);
      } else {
        onNotify('Không thể kết nối máy chủ SQLite (đang offline).');
      }
    } finally {
      setSyncing(false);
    }
  };

  const safeZaloTestUrl = getSafeExternalUrl(settings.zaloGroupUrl);
  const safeMessTestUrl = getSafeExternalUrl(settings.messengerGroupUrl);

  return (
    <div className="space-y-5">
      {/* Sub-tab switch */}
      <div className="flex w-fit items-center gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200/70">
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-semibold transition whitespace-nowrap ${
            subTab === 'history' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <History className="h-4 w-4" />
          Lịch sử
        </button>
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-semibold transition whitespace-nowrap ${
            subTab === 'settings' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Settings className="h-4 w-4" />
          Cài đặt
        </button>
      </div>

      {subTab === 'history' ? (
        <div className="space-y-4">
          {/* Today quick stats */}
          <div className="grid grid-cols-2 gap-4 sm:max-w-md">
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Quét hôm nay</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F766E]">
                {scansTodayCount}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <p className="text-xs font-medium text-slate-500">Video hoàn</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#D97706]">
                {videosTotalCount}
              </p>
            </div>
          </div>

          {/* Search & filter bar */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                {(
                  [
                    { id: 'ALL', label: 'Tất cả' },
                    { id: 'QUICK_SHARE', label: 'Quét đơn' },
                    { id: 'UNBOXING_RETURN', label: 'Video hoàn' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilterMode(item.id)}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition whitespace-nowrap ${
                      filterMode === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm mã đơn, ghi chú..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {filteredScans.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">Chưa có bản ghi lịch sử nào.</p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {filteredScans.map((rec) => {
                  const isVideo = rec.mode === 'UNBOXING_RETURN';
                  return (
                    <li
                      key={rec.id ?? rec.createdAt}
                      className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-mono text-sm font-bold text-slate-900">
                            {rec.code}
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              isVideo ? 'text-[#D97706]' : 'text-[#0F766E]'
                            }`}
                          >
                            {isVideo ? 'Video hoàn' : 'Quét đơn'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          <span className="tabular-nums">{formatDateTime(rec.createdAt)}</span>
                          {isVideo ? ` · ${formatDuration(rec.videoDurationSec)}` : ` · ${rec.barcodeFormat}`}
                          {rec.createdByName || rec.createdByUsername
                            ? ` · ${rec.createdByName || rec.createdByUsername}`
                            : ''}
                          {rec.note ? ` · ${rec.note}` : ''}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {isVideo &&
                          rec.hasServerVideo &&
                          (typeof rec.canAccessVideo === 'boolean'
                            ? rec.canAccessVideo
                            : isManager || (rec.createdByUserId != null && rec.createdByUserId === currentUser.id)) && (
                          <button
                            type="button"
                            onClick={() => onPreviewVideo(rec)}
                            className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-[#D97706] hover:bg-amber-100"
                            title="Xem video"
                            aria-label={`Xem video ${rec.code}`}
                          >
                            <Play className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const tpl = isVideo ? settings.unboxingTemplate : settings.orderTemplate;
                            await copyToClipboard(applyOrderTemplate(tpl, rec.code));
                            onNotify(`Đã sao chép mã: ${rec.code}`);
                          }}
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200"
                          title="Sao chép"
                          aria-label={`Sao chép ${rec.code}`}
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (isVideo) {
                              onShareVideo(rec);
                            } else {
                              const msg = applyOrderTemplate(settings.orderTemplate, rec.code);
                              await copyToClipboard(msg);
                              const res = await sharePlainText(msg, rec.code);
                              if (res === 'unsupported') {
                                onNotify('Đã sao chép nội dung để dán vào Zalo/Messenger.');
                              }
                            }
                          }}
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200"
                          title="Chia sẻ"
                          aria-label={`Chia sẻ ${rec.code}`}
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToReturn(rec.code)}
                          className="flex h-10 items-center gap-1 rounded-xl bg-amber-50 px-3 text-xs font-semibold text-[#D97706] hover:bg-amber-100 whitespace-nowrap"
                          title="Chuyển sang Quay hoàn"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Hoàn
                        </button>
                        {(isManager ||
                          (rec.createdByUserId != null && rec.createdByUserId === currentUser.id)) && (
                          <button
                            type="button"
                            onClick={() => setPendingDelete(rec)}
                            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title={isVideo ? 'Xóa clip (cần lý do)' : 'Xóa bản ghi'}
                            aria-label={`Xóa ${rec.code}`}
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
        </div>
      ) : (
        /* Settings Panel */
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Pinned Group Chat Links */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Nhóm chat chỉ định</h3>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-[#0068FF]">Nhóm Zalo</p>
              <input
                type="text"
                value={settings.zaloGroupName}
                onChange={(e) => onUpdateSettings({ zaloGroupName: e.target.value })}
                placeholder="Tên nhóm (vd: Kho Gửi Đơn Zalo)"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  value={settings.zaloGroupUrl}
                  onChange={(e) => onUpdateSettings({ zaloGroupUrl: e.target.value })}
                  placeholder="https://zalo.me/g/..."
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
                {safeZaloTestUrl ? (
                  <a
                    href={safeZaloTestUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0068FF] px-3.5 text-xs font-semibold text-white hover:brightness-95 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Mở thử
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="min-h-[44px] rounded-xl bg-slate-100 px-3.5 text-xs font-medium text-slate-400 whitespace-nowrap"
                  >
                    Mở thử
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2.5 border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold text-[#0084FF]">Nhóm Messenger</p>
              <input
                type="text"
                value={settings.messengerGroupName}
                onChange={(e) => onUpdateSettings({ messengerGroupName: e.target.value })}
                placeholder="Tên nhóm (vd: Nhóm Hoàn Hàng)"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  value={settings.messengerGroupUrl}
                  onChange={(e) => onUpdateSettings({ messengerGroupUrl: e.target.value })}
                  placeholder="https://m.me/j/..."
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
                {safeMessTestUrl ? (
                  <a
                    href={safeMessTestUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0084FF] px-3.5 text-xs font-semibold text-white hover:brightness-95 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Mở thử
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="min-h-[44px] rounded-xl bg-slate-100 px-3.5 text-xs font-medium text-slate-400 whitespace-nowrap"
                  >
                    Mở thử
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Message Templates */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Mẫu tin nhắn</h3>
            <p className="text-xs text-slate-500">
              Dùng biến <span className="font-mono font-semibold text-slate-800">{'{code}'}</span> để tự điền mã vận đơn khi sao chép hoặc gửi.
            </p>

            <div>
              <label htmlFor="tpl-order" className="block text-xs font-semibold text-slate-700">
                Mẫu quét mã nhanh
              </label>
              <input
                id="tpl-order"
                type="text"
                value={settings.orderTemplate}
                onChange={(e) => onUpdateSettings({ orderTemplate: e.target.value })}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Xem trước:{' '}
                <span className="font-mono text-slate-800">
                  {applyOrderTemplate(settings.orderTemplate, 'SPXVN0492817364')}
                </span>
              </p>
            </div>

            <div>
              <label htmlFor="tpl-unbox" className="block text-xs font-semibold text-slate-700">
                Mẫu gửi video hoàn
              </label>
              <input
                id="tpl-unbox"
                type="text"
                value={settings.unboxingTemplate}
                onChange={(e) => onUpdateSettings({ unboxingTemplate: e.target.value })}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Xem trước:{' '}
                <span className="font-mono text-slate-800">
                  {applyOrderTemplate(settings.unboxingTemplate, 'SPXVN0492817364')}
                </span>
              </p>
            </div>
          </div>

          {/* Scan & Recording Preferences */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Tùy chỉnh quét &amp; quay</h3>

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-4">
              <span className="text-sm font-medium text-slate-800">Tự động copy khi quét xong</span>
              <input
                type="checkbox"
                checked={settings.autoCopyOnScan}
                onChange={(e) => onUpdateSettings({ autoCopyOnScan: e.target.checked })}
                className="h-5 w-5 accent-[#0F766E]"
              />
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-4">
              <span className="text-sm font-medium text-slate-800">Âm thanh bíp xác nhận (880Hz)</span>
              <input
                type="checkbox"
                checked={settings.soundEnabled}
                onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })}
                className="h-5 w-5 accent-[#0F766E]"
              />
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-4">
              <span className="text-sm font-medium text-slate-800">Rung phản hồi khi quét / quay</span>
              <input
                type="checkbox"
                checked={settings.vibrationEnabled}
                onChange={(e) => onUpdateSettings({ vibrationEnabled: e.target.checked })}
                className="h-5 w-5 accent-[#0F766E]"
              />
            </label>

            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">Chất lượng video quay hoàn</p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'HD_720', label: '720p HD (Nhẹ máy)' },
                    { id: 'FHD_1080', label: '1080p Full HD' },
                  ] as Array<{ id: VideoQuality; label: string }>
                ).map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onUpdateSettings({ videoQuality: q.id })}
                    className={`min-h-[44px] rounded-xl px-3 text-xs font-semibold transition ${
                      settings.videoQuality === q.id
                        ? 'bg-[#0F766E] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Backup, Sync & PWA Install */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Sao lưu, dữ liệu &amp; Cài đặt PWA</h3>

            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-xs">
              <span className="flex items-center gap-2 text-slate-600">
                <Database className="h-4 w-4 text-[#0F766E]" />
                Dung lượng IndexedDB ước tính
              </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatBytes(storage.usageBytes)}
                {storage.quotaBytes > 0 ? ` / ${formatBytes(storage.quotaBytes)}` : ''}
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                Đồng bộ SQLite {unsyncedCount > 0 ? `(${unsyncedCount})` : ''}
              </button>

              {isManager && (
                <button
                  type="button"
                  onClick={() => void handleExportPackingCsv()}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Download className="h-4 w-4" />
                  Xuất CSV đóng gói
                </button>
              )}
            </div>

            <PWAInstallButton variant="full" />

            <div className="border-t border-slate-100 pt-3">
              {isManager ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-4 w-4" />
                  Xóa toàn bộ lịch sử
                </button>
              ) : (
                <p className="text-center text-xs text-slate-500">
                  Chỉ tài khoản Quản lý mới có quyền xóa toàn bộ lịch sử.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <ReasonConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.mode === 'UNBOXING_RETURN'
            ? 'Xóa clip mở hàng hoàn?'
            : 'Xóa bản ghi lịch sử?'
        }
        message={
          pendingDelete
            ? `Bản ghi mã ${pendingDelete.code} sẽ được đánh dấu xóa/hủy và ghi nhật ký kiểm tra.`
            : ''
        }
        confirmLabel="Xóa"
        reasonLabel={pendingDelete?.mode === 'UNBOXING_RETURN' ? 'Lý do xóa clip' : 'Lý do xóa'}
        reasonPlaceholder="Nhập lý do xóa..."
        requiredReason={pendingDelete?.mode === 'UNBOXING_RETURN'}
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async (reason) => {
          if (pendingDelete) {
            const target = pendingDelete;
            const res = await deleteScanRecord(target, reason);
            if (res.ok) {
              onNotify(res.warning || `Đã xóa bản ghi ${target.code}.`);
            } else {
              onNotify(res.error || 'Không thể xóa bản ghi.');
            }
          }
          setPendingDelete(null);
        }}
      />

      <ReasonConfirmDialog
        open={confirmClearAll}
        title="Xóa toàn bộ lịch sử?"
        message="Thao tác này sẽ hủy toàn bộ lịch sử đang hoạt động trên máy chủ (vẫn giữ nhật ký kiểm tra) và dọn dữ liệu cục bộ."
        confirmLabel="Xóa tất cả"
        reasonLabel="Lý do xóa toàn bộ"
        reasonPlaceholder="VD: Chốt kỳ kiểm kê cuối tháng..."
        destructive
        onCancel={() => setConfirmClearAll(false)}
        onConfirm={async (reason) => {
          const res = await clearAllHistory(reason);
          setConfirmClearAll(false);
          if (res.ok) {
            onNotify('Đã xóa toàn bộ dữ liệu lịch sử.');
          } else {
            onNotify(res.error || 'Không thể xóa toàn bộ lịch sử.');
          }
        }}
      />
    </div>
  );
}
