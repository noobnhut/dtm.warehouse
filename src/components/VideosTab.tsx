import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  Film,
  Layers,
  ListOrdered,
  Lock,
  Play,
  Search,
  Share2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '../db/database.ts';
import type { AuthUserProfile, ScanRecord } from '../types/models.ts';
import { copyToClipboard, isVideoAlreadySent, mergeSharedTarget } from '../utils/feedback.ts';
import { formatBytes, formatDateTime, formatDuration } from '../utils/format.ts';
import { deleteScanRecord, updateScanRecord } from '../utils/sync.ts';
import { ReasonConfirmDialog } from './ReasonConfirmDialog.tsx';

interface VideosTabProps {
  currentUser: AuthUserProfile;
  onPreviewVideo: (record: ScanRecord) => void;
  onStartShareQueue: (records: ScanRecord[], combinedMode: boolean) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

type SentFilter = 'all' | 'unsent' | 'zalo' | 'messenger';

function SentStatusBadge({ target }: { target?: string }) {
  const t = (target || '').toUpperCase();
  if (t === 'BOTH') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3 w-3" />
        Đã gửi Zalo &amp; Mess
      </span>
    );
  }
  if (t === 'ZALO') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-200">
        <CheckCircle2 className="h-3 w-3" />
        Đã gửi Zalo
      </span>
    );
  }
  if (t === 'MESSENGER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
        <CheckCircle2 className="h-3 w-3" />
        Đã gửi Messenger
      </span>
    );
  }
  if (t === 'CHOOSER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-teal-200">
        <CheckCircle2 className="h-3 w-3" />
        Đã gửi
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
      Chưa gửi
    </span>
  );
}

export function VideosTab({
  currentUser,
  onPreviewVideo,
  onStartShareQueue,
  onNotify,
}: VideosTabProps) {
  const isManager = currentUser.role === 'quản lý';
  const [search, setSearch] = useState('');
  const [sentFilter, setSentFilter] = useState<SentFilter>('all');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [modeDialogOpen, setModeDialogOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ScanRecord | null>(null);
  const [markingId, setMarkingId] = useState<number | null>(null);

  const videos = useLiveQuery(
    () =>
      db.scanRecords
        .where('mode')
        .equals('UNBOXING_RETURN')
        .reverse()
        .sortBy('createdAt'),
    [],
    []
  );

  const counts = useMemo(() => {
    let unsent = 0;
    let zalo = 0;
    let messenger = 0;
    for (const v of videos) {
      const t = (v.sharedTarget || '').toUpperCase();
      if (!isVideoAlreadySent(t)) unsent += 1;
      if (t === 'ZALO' || t === 'BOTH') zalo += 1;
      if (t === 'MESSENGER' || t === 'BOTH') messenger += 1;
    }
    return { all: videos.length, unsent, zalo, messenger };
  }, [videos]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      const t = (v.sharedTarget || '').toUpperCase();
      if (sentFilter === 'unsent' && isVideoAlreadySent(t)) return false;
      if (sentFilter === 'zalo' && t !== 'ZALO' && t !== 'BOTH') return false;
      if (sentFilter === 'messenger' && t !== 'MESSENGER' && t !== 'BOTH') return false;
      if (!q) return true;
      return (
        v.code.toLowerCase().includes(q) ||
        (v.videoDisplayName ?? '').toLowerCase().includes(q) ||
        v.note.toLowerCase().includes(q)
      );
    });
  }, [videos, search, sentFilter]);

  const toggleSelect = (id?: number) => {
    if (id === undefined) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    const allIds = filtered.map((v) => v.id).filter((id): id is number => typeof id === 'number');
    if (selectedIds.size === allIds.length && allIds.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allIds));
    }
  };

  const selectedRecords = useMemo(
    () => filtered.filter((v) => v.id !== undefined && selectedIds.has(v.id)),
    [filtered, selectedIds]
  );

  const handleShareSelected = () => {
    if (selectedRecords.length === 0) return;
    if (selectedRecords.length === 1) {
      onStartShareQueue(selectedRecords, false);
      setSelectMode(false);
      setSelectedIds(new Set());
    } else {
      setModeDialogOpen(true);
    }
  };

  const canAccess = (rec: ScanRecord) => {
    const isOwner = rec.createdByUserId != null && rec.createdByUserId === currentUser.id;
    return typeof rec.canAccessVideo === 'boolean' ? rec.canAccessVideo : isManager || isOwner;
  };

  const handleQuickMark = async (rec: ScanRecord, channel: 'ZALO' | 'MESSENGER') => {
    if (!rec.id || markingId === rec.id) return;
    setMarkingId(rec.id);
    try {
      const cur = (rec.sharedTarget || '').toUpperCase();
      let nextTarget: string;
      if (channel === 'ZALO') {
        if (cur === 'ZALO') nextTarget = '';
        else if (cur === 'BOTH') nextTarget = 'MESSENGER';
        else nextTarget = mergeSharedTarget(cur, 'ZALO');
      } else {
        if (cur === 'MESSENGER') nextTarget = '';
        else if (cur === 'BOTH') nextTarget = 'ZALO';
        else nextTarget = mergeSharedTarget(cur, 'MESSENGER');
      }
      const res = await updateScanRecord(rec.id, { sharedTarget: nextTarget });
      if (res.ok) {
        const label =
          nextTarget === 'BOTH'
            ? 'đã gửi Zalo & Mess'
            : nextTarget === 'ZALO'
              ? 'đã gửi Zalo'
              : nextTarget === 'MESSENGER'
                ? 'đã gửi Messenger'
                : 'chưa gửi';
        onNotify(`Đơn ${rec.code}: ${label}.`, 'success');
      } else {
        onNotify(res.error || 'Không cập nhật được trạng thái gửi.', 'error');
      }
    } finally {
      setMarkingId(null);
    }
  };

  const handleDownload = (record: ScanRecord) => {
    if (!canAccess(record)) {
      onNotify('Chỉ quản lý hoặc người quay mới được tải clip này.', 'warning');
      return;
    }
    if (!record.hasServerVideo || !record.serverId) {
      onNotify('Không tìm thấy tệp video trên máy chủ.', 'error');
      return;
    }
    const a = document.createElement('a');
    a.href = record.videoUrl || `/api/scans/${record.serverId}/video?download=1`;
    a.download = record.videoDisplayName || `HOAN_${record.code}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify('Đang tải video từ máy chủ...', 'info');
  };

  const filterChips: Array<{ id: SentFilter; label: string; count: number; activeClass: string }> = [
    { id: 'all', label: 'Tất cả', count: counts.all, activeClass: 'bg-slate-900 text-white' },
    { id: 'unsent', label: 'Chưa gửi', count: counts.unsent, activeClass: 'bg-[#D97706] text-white' },
    { id: 'zalo', label: 'Đã gửi Zalo', count: counts.zalo, activeClass: 'bg-blue-600 text-white' },
    { id: 'messenger', label: 'Đã gửi Mess', count: counts.messenger, activeClass: 'bg-indigo-600 text-white' },
  ];

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm video theo mã đơn, tên file hoặc ghi chú..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds(new Set());
              }}
              className={`flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                selectMode ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <CheckSquare className="h-4 w-4" />
              {selectMode ? 'Hủy chọn' : 'Chọn nhiều'}
            </button>

            {selectMode && (
              <>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {selectedIds.size === filtered.length && filtered.length > 0 ? 'Bỏ chọn hết' : 'Chọn hết'}
                </button>
                <button
                  type="button"
                  disabled={selectedRecords.length === 0}
                  onClick={handleShareSelected}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#D97706] px-4 text-xs font-semibold text-white transition hover:bg-[#B45309] disabled:opacity-45 whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4" />
                  Gửi ({selectedRecords.length})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Sent status filter chips */}
        <div className="flex flex-wrap items-center gap-2">
          {filterChips.map((chip) => {
            const active = sentFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setSentFilter(chip.id)}
                className={`flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition whitespace-nowrap ${
                  active ? chip.activeClass : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {chip.label}
                <span className={`font-mono text-[11px] tabular-nums ${active ? 'opacity-90' : 'text-slate-500'}`}>
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Video Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-16 text-center shadow-sm ring-1 ring-slate-200/70">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-[#D97706]">
            <Film className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-slate-900">
            {sentFilter === 'all' ? 'Chưa có video mở hàng hoàn' : 'Không có video khớp bộ lọc'}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {sentFilter === 'all'
              ? 'Chuyển sang mục Quay hoàn để quay video có nhãn mã đơn & ngày giờ tự động.'
              : 'Thử chuyển sang mục Tất cả hoặc xóa từ khóa tìm kiếm.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((rec) => {
            const isSelected = rec.id !== undefined && selectedIds.has(rec.id);
            const allowed = canAccess(rec);
            const sent = isVideoAlreadySent(rec.sharedTarget);
            const targetUpper = (rec.sharedTarget || '').toUpperCase();
            const sentZalo = targetUpper === 'ZALO' || targetUpper === 'BOTH';
            const sentMess = targetUpper === 'MESSENGER' || targetUpper === 'BOTH';
            const isBusy = rec.id !== undefined && markingId === rec.id;

            return (
              <div
                key={rec.id ?? rec.createdAt}
                className={`overflow-hidden rounded-2xl bg-white shadow-sm transition ring-1 ${
                  isSelected
                    ? 'ring-2 ring-[#D97706]'
                    : sent
                      ? 'ring-emerald-200/80'
                      : 'ring-slate-200/70'
                }`}
              >
                {/* Thumbnail */}
                <button
                  type="button"
                  disabled={!allowed}
                  onClick={() => {
                    if (!allowed) return;
                    if (selectMode) toggleSelect(rec.id);
                    else onPreviewVideo(rec);
                  }}
                  className="group relative block aspect-video w-full overflow-hidden bg-slate-900 text-left disabled:cursor-not-allowed"
                >
                  {allowed && rec.videoThumbnail ? (
                    <img
                      src={rec.videoThumbnail}
                      alt={`Video mở hàng hoàn ${rec.code}`}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center text-slate-400">
                      {allowed ? <Film className="h-8 w-8" /> : <Lock className="h-7 w-7 text-amber-400/80" />}
                      <span className="mt-1 text-xs">
                        {!allowed
                          ? 'Chỉ quản lý / người quay'
                          : rec.hasServerVideo
                            ? 'Video trên Supabase'
                            : 'Video đã tải về máy'}
                      </span>
                    </div>
                  )}

                  <div className="absolute right-2.5 top-2.5">
                    <SentStatusBadge target={rec.sharedTarget} />
                  </div>

                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 pb-2.5 pt-8">
                    <span className="font-mono text-xs font-semibold tabular-nums text-white">
                      {formatDuration(rec.videoDurationSec)}
                    </span>
                    {!selectMode && allowed && rec.hasServerVideo && (
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow">
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      </span>
                    )}
                  </div>

                  {selectMode && allowed && (
                    <div className="absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950/75 text-white">
                      {isSelected ? (
                        <CheckSquare className="h-5 w-5 text-amber-400" />
                      ) : (
                        <Square className="h-5 w-5 text-white/80" />
                      )}
                    </div>
                  )}
                </button>

                {/* Metadata & Actions */}
                <div className="p-4">
                  <p className="truncate font-mono text-sm font-bold text-slate-900">{rec.code}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {formatDateTime(rec.createdAt)}
                    {rec.videoSizeBytes ? ` · ${formatBytes(rec.videoSizeBytes)}` : ''}
                  </p>
                  {(rec.createdByName || rec.createdByUsername) && (
                    <p className="mt-0.5 truncate text-[11px] font-medium text-slate-600">
                      Quay bởi: {rec.createdByName || rec.createdByUsername}
                    </p>
                  )}
                  {rec.videoDisplayName && (
                    <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
                      {rec.videoDisplayName}
                    </p>
                  )}

                  {/* Quick 1-tap Zalo / Messenger mark toggles */}
                  {allowed && (
                    <div className="mt-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickMark(rec, 'ZALO')}
                        className={`flex min-h-[28px] flex-1 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition disabled:opacity-50 ${
                          sentZalo
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'bg-slate-50 text-slate-600 ring-1 ring-slate-200 hover:bg-blue-50 hover:text-blue-700'
                        }`}
                      >
                        <CheckCircle2 className={`h-3 w-3 ${sentZalo ? 'opacity-100' : 'opacity-40'}`} />
                        {sentZalo ? 'Đã gửi Zalo' : 'Đánh dấu Zalo'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickMark(rec, 'MESSENGER')}
                        className={`flex min-h-[28px] flex-1 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition disabled:opacity-50 ${
                          sentMess
                            ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                            : 'bg-slate-50 text-slate-600 ring-1 ring-slate-200 hover:bg-indigo-50 hover:text-indigo-700'
                        }`}
                      >
                        <CheckCircle2 className={`h-3 w-3 ${sentMess ? 'opacity-100' : 'opacity-40'}`} />
                        {sentMess ? 'Đã gửi Mess' : 'Đánh dấu Mess'}
                      </button>
                    </div>
                  )}

                  <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
                    {allowed ? (
                      rec.hasServerVideo ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onStartShareQueue([rec], false)}
                            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
                              sent
                                ? 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                : 'bg-[#D97706] text-white hover:bg-[#B45309]'
                            }`}
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            {sent ? 'Gửi lại' : 'Gửi 2 chạm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownload(rec)}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                            aria-label={`Tải video ${rec.code}`}
                          >
                            <Download className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await copyToClipboard(rec.code);
                            onNotify(`Đã sao chép mã đơn: ${rec.code}`, 'success');
                          }}
                          className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Sao chép mã (video ở máy)
                        </button>
                      )
                    ) : (
                      <div className="flex min-h-[40px] flex-1 items-center gap-1.5 rounded-xl bg-slate-50 px-3 text-[11px] font-medium text-slate-500">
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        Không có quyền xem/tải
                      </div>
                    )}
                    {(isManager ||
                      (rec.createdByUserId != null && rec.createdByUserId === currentUser.id)) && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(rec)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                        title={isManager ? 'Xóa clip (Quản lý)' : 'Xóa clip của bạn'}
                        aria-label={`Xóa video ${rec.code}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Multi-video share mode picker dialog */}
      {modeDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Chọn cách gửi {selectedRecords.length} video
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Áp dụng quy trình 2 chạm an toàn cho Zalo &amp; Messenger.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModeDialogOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setModeDialogOpen(false);
                  onStartShareQueue(selectedRecords, false);
                  setSelectMode(false);
                  setSelectedIds(new Set());
                }}
                className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left transition hover:border-[#0F766E] hover:bg-teal-50/40"
              >
                <ListOrdered className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Từng video → Tin nhắn mã riêng
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Gửi lần lượt từng cặp video + tin nhắn mã đơn cho đến hết.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setModeDialogOpen(false);
                  onStartShareQueue(selectedRecords, true);
                  setSelectMode(false);
                  setSelectedIds(new Set());
                }}
                className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left transition hover:border-[#D97706] hover:bg-amber-50/50"
              >
                <Layers className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Gộp hết video → 1 tin nhắn danh sách
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Gửi toàn bộ video rồi gửi 1 tin nhắn đánh số Video 1, Video 2...
                  </p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      <ReasonConfirmDialog
        open={Boolean(pendingDelete)}
        title="Xóa clip mở hàng hoàn?"
        message={
          pendingDelete
            ? `Xóa clip đơn ${pendingDelete.code} (${pendingDelete.videoDisplayName ?? ''})? Thao tác sẽ được ghi vào nhật ký kiểm tra.`
            : ''
        }
        confirmLabel="Xóa clip"
        reasonLabel="Lý do xóa clip"
        reasonPlaceholder="VD: Quay nhầm mã, clip mờ..."
        requiredReason
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async (reason) => {
          if (pendingDelete) {
            const target = pendingDelete;
            const res = await deleteScanRecord(target, reason);
            if (res.ok) {
              onNotify(res.warning || `Đã xóa clip ${target.code} khỏi máy chủ.`, 'success');
            } else {
              onNotify(res.error || 'Không thể xóa clip.', 'error');
            }
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
