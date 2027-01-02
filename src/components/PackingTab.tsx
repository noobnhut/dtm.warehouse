import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  Lock,
  PackageCheck,
  Pencil,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../db/database.ts';
import {
  type AppSettings,
  type AuthUserProfile,
  type PackingRecord,
} from '../types/models.ts';
import {
  formatDateTime,
  formatPackingExportList,
  startOfTodayMs,
} from '../utils/format.ts';
import {
  copyToClipboard,
  formatScanFormatLabel,
  playScanBeep,
  sharePlainText,
  triggerVibration,
} from '../utils/feedback.ts';
import { apiFetch } from '../utils/api.ts';
import {
  deletePackingRecord,
  exportPackingExcel,
  savePackingRecord,
  updatePackingRecordNote,
} from '../utils/sync.ts';
import { useHardwareScanner } from '../utils/useHardwareScanner.ts';
import { useOnlineStatus } from '../utils/useOnlineStatus.ts';
import { BarcodeScannerBox } from './BarcodeScannerBox.tsx';
import { PackingExcelModal } from './PackingExcelModal.tsx';
import { ReasonConfirmDialog } from './ReasonConfirmDialog.tsx';
import { getInitials } from './ProfileModal.tsx';

function toLocalDateTimeInputValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface PackingTabProps {
  settings: AppSettings;
  currentUser: AuthUserProfile;
  prefillCode: string;
  onPrefillConsumed: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function PackingTab({
  settings,
  currentUser,
  prefillCode,
  onPrefillConsumed,
  onNotify,
}: PackingTabProps) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [currentUser.avatarUrl]);

  const isOnline = useOnlineStatus();
  const activePackerName = currentUser.displayName;
  const isManager = currentUser.role === 'quản lý';

  const [managedUsers, setManagedUsers] = useState<
    Array<{ id: string; displayName: string; isActive: boolean }>
  >([]);
  const [orderCode, setOrderCode] = useState('');
  const [note, setNote] = useState('');
  const [useCustomTime, setUseCustomTime] = useState(false);
  const [customTimeInput, setCustomTimeInput] = useState(() => toLocalDateTimeInputValue(Date.now()));
  const [scannerOpen, setScannerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'today' | 'all'>('today');
  const [packerFilter, setPackerFilter] = useState<string>('ALL');
  const [lastResult, setLastResult] = useState<{
    code: string;
    blocked: boolean;
    message?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [dupCheck, setDupCheck] = useState<{
    duplicateToday: boolean;
    duplicateAllTime: boolean;
    todayCount: number;
    totalCount: number;
    matches: Array<{ id: number; packerName: string; packedAt: number }>;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PackingRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<PackingRecord | null>(null);
  const [editNote, setEditNote] = useState('');
  const [editTimeInput, setEditTimeInput] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [cancelledRecords, setCancelledRecords] = useState<PackingRecord[]>([]);
  const [loadingCancelled, setLoadingCancelled] = useState(false);
  const [excelImportOpen, setExcelImportOpen] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (prefillCode) {
      setOrderCode(prefillCode);
      onPrefillConsumed();
    }
  }, [prefillCode, onPrefillConsumed]);

  // Fetch real user list for managers so filter matches system accounts
  useEffect(() => {
    if (!isManager || !isOnline) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/users');
        if (!res.ok || cancelled) return;
        const rows = (await res.json()) as Array<{
          id: string;
          displayName: string;
          isActive: boolean;
        }>;
        if (!cancelled && Array.isArray(rows)) {
          setManagedUsers(
            rows
              .filter((u) => typeof u?.displayName === 'string' && u.displayName.trim().length > 0)
              .map((u) => ({
                id: u.id,
                displayName: u.displayName.trim(),
                isActive: Boolean(u.isActive),
              }))
          );
        }
      } catch {
        // Keep existing user list / record-derived names when offline or forbidden
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isManager, isOnline]);

  // Debounced & abortable duplicate check
  useEffect(() => {
    const clean = orderCode.trim();
    if (clean.length < 3 || !navigator.onLine) {
      setDupCheck(null);
      return;
    }
    const controller = new AbortController();
    const id = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await apiFetch(
            `/api/packing/check-duplicate?orderCode=${encodeURIComponent(clean)}`,
            { signal: controller.signal }
          );
          if (!res.ok || controller.signal.aborted) return;
          const data = (await res.json()) as {
            duplicateToday: boolean;
            duplicateAllTime: boolean;
            todayCount: number;
            totalCount: number;
            matches: Array<{ id: number; packerName: string; packedAt: number }>;
          };
          if (!controller.signal.aborted) {
            setDupCheck(data.duplicateAllTime ? data : null);
          }
        } catch {
          if (!controller.signal.aborted) setDupCheck(null);
        }
      })();
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(id);
    };
  }, [orderCode]);

  // Fetch cancelled records when manager toggles view
  useEffect(() => {
    if (!isManager || !showCancelled) {
      setCancelledRecords([]);
      return;
    }
    let cancelled = false;
    setLoadingCancelled(true);
    void (async () => {
      try {
        const res = await apiFetch(`/api/packing?scope=${scope}&includeCancelled=1`);
        if (!res.ok || cancelled) return;
        const rows = (await res.json()) as Array<{
          id: number;
          orderCode: string;
          packerName: string;
          packedAt: number;
          note: string;
          status?: 'active' | 'cancelled';
          cancelledByUsername?: string;
          cancelledAt?: number | null;
          cancelReason?: string;
        }>;
        if (!cancelled) {
          setCancelledRecords(
            rows
              .filter((r) => r.status === 'cancelled')
              .map((r) => ({
                serverId: r.id,
                orderCode: r.orderCode,
                packerName: r.packerName,
                packedAt: r.packedAt,
                note: r.note,
                status: 'cancelled',
                cancelledByUsername: r.cancelledByUsername,
                cancelledAt: r.cancelledAt,
                cancelReason: r.cancelReason,
              }))
          );
        }
      } finally {
        if (!cancelled) setLoadingCancelled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isManager, showCancelled, scope, lastResult]);

  const allRecords = useLiveQuery(
    () => db.packingRecords.orderBy('packedAt').reverse().toArray(),
    [],
    []
  );

  const lastScannedCode = useLiveQuery(
    () =>
      db.scanRecords
        .orderBy('createdAt')
        .reverse()
        .first()
        .then((r) => r?.code ?? ''),
    [],
    ''
  );

  const todayStart = startOfTodayMs();

  const todayRecords = useMemo(
    () => allRecords.filter((r) => r.packedAt >= todayStart),
    [allRecords, todayStart]
  );

  const packerList = useMemo(() => {
    const seen = new Set<string>();
    const add = (name: string | undefined | null) => {
      const clean = (name ?? '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
      }
    };

    // Active accounts first, then current user, then inactive accounts, then any historical packers in records
    for (const u of managedUsers) {
      if (u.isActive) add(u.displayName);
    }
    add(activePackerName);
    for (const u of managedUsers) {
      if (!u.isActive) add(u.displayName);
    }
    for (const r of allRecords) {
      add(r.packerName);
    }

    return Array.from(seen);
  }, [managedUsers, activePackerName, allRecords]);

  const packerCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of packerList) map[p] = 0;
    for (const r of todayRecords) {
      map[r.packerName] = (map[r.packerName] ?? 0) + 1;
    }
    return map;
  }, [todayRecords, packerList]);

  const scopePackerCounts = useMemo(() => {
    const base = scope === 'today' ? todayRecords : allRecords;
    const map: Record<string, number> = {};
    for (const p of packerList) map[p] = 0;
    for (const r of base) {
      map[r.packerName] = (map[r.packerName] ?? 0) + 1;
    }
    return map;
  }, [scope, todayRecords, allRecords, packerList]);

  const filteredRecords = useMemo(() => {
    const base = scope === 'today' ? todayRecords : allRecords;
    const q = search.trim().toLowerCase();
    return base.filter((r) => {
      if (packerFilter !== 'ALL' && r.packerName !== packerFilter) return false;
      if (!q) return true;
      return (
        r.orderCode.toLowerCase().includes(q) ||
        r.packerName.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q)
      );
    });
  }, [scope, todayRecords, allRecords, packerFilter, search]);

  const commitPacking = async (rawCode: string, customNote?: string, scanFormat?: string) => {
    const clean = rawCode.trim();
    if (!clean) {
      onNotify('Vui lòng nhập hoặc quét mã đơn trước khi lưu.', 'warning');
      return;
    }
    if (saving) return;

    let packedAt: number | undefined;
    if (useCustomTime) {
      const parsed = Date.parse(customTimeInput);
      if (!customTimeInput || !Number.isFinite(parsed)) {
        onNotify('Vui lòng chọn ngày giờ đóng gói hợp lệ.', 'warning');
        return;
      }
      if (parsed > Date.now() + 24 * 60 * 60 * 1000) {
        onNotify('Giờ đóng gói không được vượt quá 24 giờ trong tương lai.', 'warning');
        return;
      }
      packedAt = parsed;
    }

    setSaving(true);
    try {
      const res = await savePackingRecord({
        orderCode: clean,
        packerName: activePackerName,
        note: customNote !== undefined ? customNote : note,
        packedAt,
      });

      if (!res.ok) {
        playScanBeep(settings.soundEnabled);
        triggerVibration(settings.vibrationEnabled, [100, 60, 100]);
        const msg =
          res.error || `Mã đơn ${clean} đã tồn tại. Không thể thêm trùng.`;
        setLastResult({ code: clean, blocked: true, message: msg });
        onNotify(msg, 'error');
        return;
      }

      playScanBeep(settings.soundEnabled);
      triggerVibration(settings.vibrationEnabled, 60);

      setLastResult({ code: clean, blocked: false });
      setOrderCode('');
      setNote('');
      setDupCheck(null);
      const prefix = scanFormat ? `Quét ${formatScanFormatLabel(scanFormat)} thành công · ` : '';
      onNotify(`${prefix}Đã lưu đóng gói: ${clean} — ${activePackerName}`, 'success');
    } finally {
      setSaving(false);
    }
  };

  // Support USB / Bluetooth HID barcode & QR scanners on PackingTab
  useHardwareScanner({
    enabled: !scannerOpen && !editingRecord && !pendingDelete && !excelImportOpen,
    onScan: (code) => {
      void commitPacking(code, note, 'HARDWARE_SCANNER');
    },
  });

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await commitPacking(orderCode, note);
  };

  const handleCopyList = async () => {
    const text = formatPackingExportList(filteredRecords, scope === 'today');
    const ok = await copyToClipboard(text);
    if (ok) {
      onNotify(`Đã sao chép danh sách (${filteredRecords.length} đơn).`);
    }
  };

  const handleShareList = async () => {
    const text = formatPackingExportList(filteredRecords, scope === 'today');
    await copyToClipboard(text);
    const res = await sharePlainText(text, 'Danh sách đóng gói');
    if (res === 'unsupported') {
      onNotify('Đã sao chép danh sách để dán vào Zalo/Messenger.');
    }
  };

  const handleExportExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    const res = await exportPackingExcel({
      scope,
      q: search,
      packer: packerFilter,
      includeCancelled: isManager && showCancelled,
    });
    setExportingExcel(false);
    if (res.ok) {
      onNotify('Đã xuất file Excel đơn đóng gói.', 'success');
    } else {
      onNotify(res.error || 'Không thể xuất file Excel.', 'error');
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
      {/* Left column: Input form + Today stats */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Ghi nhận đóng gói</h2>
            <span className="text-xs text-slate-500">
              {useCustomTime ? 'Giờ tự nhập' : 'Tự động lưu giờ gói'}
            </span>
          </div>

          {/* Locked packer info from currently logged-in account */}
          <div className="mt-4">
            <p className="mb-2 text-xs font-medium text-slate-600">Người đóng gói</p>
            <div className="flex items-center gap-3 rounded-xl border border-teal-200/80 bg-teal-50/60 px-3.5 py-2.5">
              {currentUser.avatarUrl && !avatarFailed ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={activePackerName}
                  onError={() => setAvatarFailed(true)}
                  className="h-10 w-10 shrink-0 rounded-xl object-cover ring-1 ring-teal-200"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F766E] text-xs font-bold text-white">
                  {getInitials(activePackerName)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-slate-900">{activePackerName}</p>
                <p className="truncate font-mono text-xs text-slate-500">{currentUser.username}</p>
              </div>
              <div
                className="flex shrink-0 items-center gap-1 rounded-lg bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] ring-1 ring-teal-200/70"
                title="Cố định theo tài khoản đang đăng nhập"
              >
                <Lock className="h-3 w-3" />
                Tài khoản
              </div>
            </div>
          </div>

          {/* Order code input form */}
          <form onSubmit={handleFormSubmit} className="mt-4 space-y-3">
            <div>
              <label htmlFor="packing-order-code" className="block text-xs font-medium text-slate-600">
                Mã đơn hàng
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="packing-order-code"
                  type="text"
                  value={orderCode}
                  onChange={(e) => setOrderCode(e.target.value)}
                  placeholder="Nhập hoặc quét mã đơn..."
                  className="min-h-[46px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => setScannerOpen(true)}
                  className="flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                  title="Quét camera & tự động lưu"
                  aria-label="Quét mã bằng camera"
                >
                  <Camera className="h-5 w-5" />
                </button>
              </div>
              {lastScannedCode && (
                <button
                  type="button"
                  onClick={() => setOrderCode(lastScannedCode)}
                  className="mt-2 inline-flex min-h-[34px] items-center gap-1.5 text-xs font-semibold text-[#0F766E] hover:underline"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Dùng mã vừa quét: <span className="font-mono">{lastScannedCode}</span>
                </button>
              )}
            </div>

            <div>
              <label htmlFor="packing-note" className="block text-xs font-medium text-slate-600">
                Ghi chú (tùy chọn)
              </label>
              <input
                id="packing-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ví dụ: Hàng dễ vỡ, kèm quà..."
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <Clock className="h-4 w-4 text-[#0F766E]" />
                  Tự chọn giờ đóng gói
                </span>
                <input
                  type="checkbox"
                  checked={useCustomTime}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setUseCustomTime(checked);
                    if (checked) {
                      setCustomTimeInput(toLocalDateTimeInputValue(Date.now()));
                    }
                  }}
                  className="h-4 w-4 accent-[#0F766E]"
                />
              </label>

              {useCustomTime ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <input
                    id="packing-custom-time"
                    type="datetime-local"
                    value={customTimeInput}
                    onChange={(e) => setCustomTimeInput(e.target.value)}
                    className="min-h-[42px] flex-1 min-w-[190px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomTimeInput(toLocalDateTimeInputValue(Date.now()))}
                    className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0F766E] hover:bg-teal-50 whitespace-nowrap"
                  >
                    Giờ hiện tại
                  </button>
                </div>
              ) : (
                <p className="mt-1 pl-6 text-[11px] text-slate-500">
                  Đang tự động lấy giờ máy chủ khi lưu.
                </p>
              )}
            </div>

            {dupCheck && (
              <div className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-900 ring-1 ring-red-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0">
                  <p className="font-semibold">
                    Mã đơn đã trùng — không thể thêm mới
                  </p>
                  <p className="mt-0.5 text-[11px] text-red-800">
                    {dupCheck.duplicateToday
                      ? `Đã có ${dupCheck.todayCount} lần đóng gói hôm nay.`
                      : `Đã có ${dupCheck.totalCount} lần đóng gói trước đó.`}
                    {dupCheck.matches[0]
                      ? ` Gần nhất: ${dupCheck.matches[0].packerName} · ${formatDateTime(dupCheck.matches[0].packedAt)}`
                      : ''}
                  </p>
                </div>
              </div>
            )}

            {!isOnline && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 ring-1 ring-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  Đang mất kết nối mạng. Tắt tạo đơn đóng gói offline để đảm bảo ghi nhận đúng người thao tác.
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={!isOnline || saving || Boolean(dupCheck)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-4 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              <PackageCheck className="h-5 w-5" />
              {!isOnline
                ? 'Cần kết nối mạng để lưu'
                : saving
                  ? 'Đang lưu...'
                  : dupCheck
                    ? 'Mã đã trùng (không thể lưu)'
                    : 'Lưu đóng gói'}
            </button>
          </form>

          {lastResult && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-xs font-medium ${
                lastResult.blocked
                  ? 'bg-red-50 text-red-900 ring-1 ring-red-200'
                  : 'bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200'
              }`}
            >
              {lastResult.blocked ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" />
              )}
              <div>
                <p>
                  {lastResult.blocked
                    ? lastResult.message || `Mã đơn ${lastResult.code} đã trùng, không thể thêm.`
                    : `Đã lưu thành công đơn ${lastResult.code}.`}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Today summary stats card */}
        <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex items-baseline justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Thống kê hôm nay</h3>
            <span className="font-mono text-2xl font-bold tabular-nums text-[#0F766E]">
              {todayRecords.length}
              <span className="ml-1 font-sans text-xs font-medium text-slate-500">đơn</span>
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
            {packerList.map((packer) => {
              const count = packerCounts[packer] ?? 0;
              const isFiltered = packerFilter === packer;
              return (
                <button
                  key={packer}
                  type="button"
                  onClick={() => setPackerFilter(isFiltered ? 'ALL' : packer)}
                  className={`flex min-h-[48px] items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                    isFiltered
                      ? 'bg-[#0F766E] text-white'
                      : 'bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate text-xs font-medium">{packer}</span>
                  <span
                    className={`ml-2 font-mono text-sm font-bold tabular-nums ${
                      isFiltered ? 'text-white' : 'text-[#0F766E]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          {packerFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setPackerFilter('ALL')}
              className="mt-3 text-xs font-semibold text-[#0F766E] hover:underline"
            >
              Xóa bộ lọc người gói ({packerFilter})
            </button>
          )}
        </div>
      </div>

      {/* Right column: List + Filter + Export */}
      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setScope('today')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                scope === 'today' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Hôm nay ({todayRecords.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                scope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tất cả ({allRecords.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => setExcelImportOpen(true)}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-[#0F766E] hover:bg-emerald-100/80 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập Excel
            </button>
            <button
              type="button"
              disabled={!isOnline || exportingExcel}
              onClick={handleExportExcel}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingExcel ? 'Đang xuất...' : 'Xuất Excel'}
            </button>
            <button
              type="button"
              onClick={handleCopyList}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" />
              Sao chép
            </button>
            <button
              type="button"
              onClick={handleShareList}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0068FF] px-3 text-xs font-semibold text-white hover:brightness-95 whitespace-nowrap"
            >
              <Share2 className="h-3.5 w-3.5" />
              Gửi danh sách
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo mã đơn, người gói hoặc ghi chú..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
            />
          </div>
          <select
            value={packerFilter}
            onChange={(e) => setPackerFilter(e.target.value)}
            aria-label="Lọc theo danh sách user"
            className="min-h-[44px] max-w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-[#0F766E] focus:outline-none sm:max-w-[210px]"
          >
            <option value="ALL">
              Tất cả user ({scope === 'today' ? todayRecords.length : allRecords.length})
            </option>
            {packerList.map((packer) => (
              <option key={packer} value={packer}>
                {packer} ({scopePackerCounts[packer] ?? 0})
              </option>
            ))}
          </select>
          {isManager && (
            <button
              type="button"
              onClick={() => setShowCancelled((v) => !v)}
              className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition whitespace-nowrap ${
                showCancelled
                  ? 'border-amber-300 bg-amber-50 text-[#B45309]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {showCancelled ? 'Ẩn đơn đã hủy' : 'Hiện đã hủy'}
            </button>
          )}
        </div>

        {filteredRecords.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Chưa có bản ghi đóng gói phù hợp.
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {filteredRecords.map((rec, idx) => {
              const canEdit =
                isManager ||
                (rec.createdByUserId != null && rec.createdByUserId === currentUser.id);
              return (
                <li
                  key={rec.id ?? `${rec.orderCode}-${rec.packedAt}`}
                  className="flex items-start justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-xs text-slate-400 tabular-nums">{idx + 1}.</span>
                      <span className="truncate font-mono text-sm font-semibold tabular-nums text-slate-900">
                        {rec.orderCode}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-5 text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">{rec.packerName}</span>
                      {' · '}
                      <span className="tabular-nums">{formatDateTime(rec.packedAt)}</span>
                      {rec.note ? ` | ${rec.note}` : ''}
                    </p>
                    {rec.updatedAt && rec.updatedByUsername && (
                      <p className="mt-0.5 pl-5 text-[11px] text-slate-400">
                        Đã sửa bởi {rec.updatedByUsername} · {formatDateTime(rec.updatedAt)}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRecord(rec);
                          setEditNote(rec.note || '');
                          setEditTimeInput(toLocalDateTimeInputValue(rec.packedAt));
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        title="Sửa ghi chú đơn"
                        aria-label={`Sửa ghi chú đơn ${rec.orderCode}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                    {isManager && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(rec)}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                        title="Hủy đơn đóng gói (Quản lý)"
                        aria-label={`Hủy đơn ${rec.orderCode}`}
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

        {isManager && showCancelled && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Đơn đã hủy ({cancelledRecords.length})
            </h3>
            {loadingCancelled ? (
              <p className="py-4 text-center text-xs text-slate-500">Đang tải lịch sử hủy...</p>
            ) : cancelledRecords.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">Không có đơn đã hủy.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {cancelledRecords.map((rec) => (
                  <li key={`c-${rec.serverId ?? rec.orderCode}`} className="py-2.5 text-xs text-slate-500">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-600 line-through">
                        {rec.orderCode}
                      </span>
                      <span className="text-[11px] text-red-600 font-medium">Đã hủy</span>
                    </div>
                    <p className="mt-0.5">
                      Gói bởi {rec.packerName} · {formatDateTime(rec.packedAt)}
                    </p>
                    <p className="mt-0.5 text-red-700">
                      Hủy bởi {rec.cancelledByUsername || '—'}
                      {rec.cancelledAt ? ` · ${formatDateTime(rec.cancelledAt)}` : ''}
                      {rec.cancelReason ? ` · Lý do: ${rec.cancelReason}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Inline Camera Scanner Modal (auto-saves immediately on scan!) */}
      {scannerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Quét &amp; tự động lưu đóng gói</h3>
                <p className="text-xs text-slate-500">Người gói: {activePackerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <BarcodeScannerBox
              elementId="qr-reader-packing"
              active={scannerOpen}
              compact
              onScanSuccess={(code, format) => {
                setScannerOpen(false);
                void commitPacking(code, note, format);
              }}
            />
          </div>
        </div>
      )}

      {editingRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => !savingEdit && setEditingRecord(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              let nextPackedAt: number | undefined;
              if (editTimeInput) {
                const parsed = Date.parse(editTimeInput);
                if (!Number.isFinite(parsed)) {
                  onNotify('Giờ đóng gói không hợp lệ.');
                  return;
                }
                if (parsed > Date.now() + 24 * 60 * 60 * 1000) {
                  onNotify('Giờ đóng gói không được vượt quá 24 giờ trong tương lai.');
                  return;
                }
                nextPackedAt = parsed;
              }
              setSavingEdit(true);
              const res = await updatePackingRecordNote(editingRecord, editNote, nextPackedAt);
              setSavingEdit(false);
              if (res.ok) {
                onNotify(`Đã cập nhật đơn ${editingRecord.orderCode}.`);
                setEditingRecord(null);
              } else {
                onNotify(res.error || 'Không thể cập nhật đơn.');
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Sửa thông tin đơn</h3>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="font-mono text-xs font-semibold text-slate-600">
              {editingRecord.orderCode}
            </p>
            <div>
              <label htmlFor="edit-packing-time" className="mb-1 block text-xs font-medium text-slate-600">
                Giờ đóng gói
              </label>
              <input
                id="edit-packing-time"
                type="datetime-local"
                value={editTimeInput}
                onChange={(e) => setEditTimeInput(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="edit-packing-note" className="mb-1 block text-xs font-medium text-slate-600">
                Ghi chú
              </label>
              <textarea
                id="edit-packing-note"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Nhập ghi chú..."
                className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingRecord(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="min-h-[42px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:opacity-60"
              >
                {savingEdit ? 'Đang lưu...' : 'Lưu ghi chú'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ReasonConfirmDialog
        open={isManager && Boolean(pendingDelete)}
        title="Hủy bản ghi đóng gói?"
        message={
          pendingDelete
            ? `Đơn ${pendingDelete.orderCode} (${pendingDelete.packerName}) sẽ được chuyển sang trạng thái đã hủy và giữ lại lịch sử kiểm tra.`
            : ''
        }
        confirmLabel="Hủy đơn"
        reasonLabel="Lý do hủy đơn"
        reasonPlaceholder="VD: Quét nhầm mã, đơn hoàn hủy..."
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async (reason) => {
          if (pendingDelete) {
            const target = pendingDelete;
            const res = await deletePackingRecord(target, reason);
            if (res.ok) {
              onNotify(`Đã hủy đơn ${target.orderCode}.`);
              if (showCancelled) {
                setLastResult((prev) =>
                  prev ? { ...prev } : { code: target.orderCode, blocked: false }
                );
              }
            } else {
              onNotify(res.error || 'Không thể hủy đơn đóng gói.');
            }
          }
          setPendingDelete(null);
        }}
      />
      <PackingExcelModal
        open={excelImportOpen}
        isManager={isManager}
        isOnline={isOnline}
        onClose={() => setExcelImportOpen(false)}
        onNotify={onNotify}
        onImported={() => {
          setLastResult(null);
        }}
      />
    </div>
  );
}
