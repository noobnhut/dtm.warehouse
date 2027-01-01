import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  Copy,
  ExternalLink,
  Keyboard,
  MessageCircle,
  PackageCheck,
  RotateCcw,
  ScanLine,
  Send,
  Share2,
  Video,
} from 'lucide-react';
import { db } from '../db/database.ts';
import type { AppSettings, ScanRecord, ShareTarget } from '../types/models.ts';
import {
  applyOrderTemplate,
  formatDateTime,
  formatTimeOnly,
  getSafeExternalUrl,
  isRestrictedInAppBrowser,
  startOfTodayMs,
} from '../utils/format.ts';
import {
  copyToClipboard,
  formatScanFormatLabel,
  playScanBeep,
  sharePlainText,
  triggerVibration,
} from '../utils/feedback.ts';
import { saveScanRecord, updateScanRecord } from '../utils/sync.ts';
import { useHardwareScanner } from '../utils/useHardwareScanner.ts';
import { useOnlineStatus } from '../utils/useOnlineStatus.ts';
import { BarcodeScannerBox } from './BarcodeScannerBox.tsx';

interface ScanTabProps {
  settings: AppSettings;
  onJumpToPacking: (code: string) => void;
  onJumpToReturn: (code: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ScanTab({ settings, onJumpToPacking, onJumpToReturn, onNotify }: ScanTabProps) {
  const [paused, setPaused] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [activeRecord, setActiveRecord] = useState<ScanRecord | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [copiedJustNow, setCopiedJustNow] = useState(false);

  const isOnline = useOnlineStatus();
  const showInAppWarning = useMemo(() => isRestrictedInAppBrowser(), []);

  const recentScans = useLiveQuery(
    () =>
      db.scanRecords
        .where('mode')
        .equals('QUICK_SHARE')
        .reverse()
        .sortBy('createdAt')
        .then((rows) => rows.slice(0, 6)),
    [],
    []
  );

  const todayCount = useLiveQuery(
    () =>
      db.scanRecords
        .where('createdAt')
        .aboveOrEqual(startOfTodayMs())
        .and((r) => r.mode === 'QUICK_SHARE')
        .count(),
    [],
    0
  );

  const handleRecognizedCode = async (rawCode: string, format: string) => {
    const clean = rawCode.trim();
    if (!clean) return;

    // Pause camera immediately to avoid duplicate consecutive scans
    setPaused(true);
    setManualOpen(false);
    playScanBeep(settings.soundEnabled);
    triggerVibration(settings.vibrationEnabled, 70);

    if (!navigator.onLine) {
      onNotify('Cần kết nối mạng để lưu lượt quét đúng người thao tác.');
      setPaused(false);
      return;
    }

    const res = await saveScanRecord({
      code: clean,
      barcodeFormat: format || 'MANUAL',
      mode: 'QUICK_SHARE',
      note: '',
      sharedTarget: settings.autoCopyOnScan ? 'COPY_ONLY' : '',
      videoDurationSec: 0,
      createdAt: Date.now(),
    });

    if (!res.ok || !res.record) {
      onNotify(res.error || 'Không thể lưu lượt quét.');
      setPaused(false);
      return;
    }

    setActiveRecord(res.record);
    setNoteDraft('');

    const formatLabel = formatScanFormatLabel(format);
    const message = applyOrderTemplate(settings.orderTemplate, clean);
    if (settings.autoCopyOnScan) {
      const ok = await copyToClipboard(message);
      if (ok) {
        setCopiedJustNow(true);
        window.setTimeout(() => setCopiedJustNow(false), 2000);
        onNotify(`Quét ${formatLabel} thành công & đã sao chép: ${clean}`, 'success');
      } else {
        onNotify(`Quét ${formatLabel} thành công: ${clean}`, 'success');
      }
    } else {
      onNotify(`Quét ${formatLabel} thành công: ${clean}`, 'success');
    }
  };

  // Support USB / Bluetooth HID barcode & QR scanners globally on this tab
  useHardwareScanner({
    enabled: !manualOpen,
    onScan: (code) => {
      void handleRecognizedCode(code, 'HARDWARE_SCANNER');
    },
  });

  const buildMessage = () => {
    if (!activeRecord) return '';
    const base = applyOrderTemplate(settings.orderTemplate, activeRecord.code);
    return noteDraft.trim() ? `${base}\nGhi chú: ${noteDraft.trim()}` : base;
  };

  const persistNoteIfChanged = async () => {
    if (!activeRecord?.id) return;
    const trimmed = noteDraft.trim();
    if (trimmed === activeRecord.note) return;
    await updateScanRecord(activeRecord.id, { note: trimmed });
    setActiveRecord({ ...activeRecord, note: trimmed });
  };

  const handleCopy = async () => {
    if (!activeRecord) return;
    await persistNoteIfChanged();
    const ok = await copyToClipboard(buildMessage());
    if (ok) {
      setCopiedJustNow(true);
      window.setTimeout(() => setCopiedJustNow(false), 2000);
      onNotify('Đã sao chép nội dung mã đơn.');
    }
  };

  const handleShare = async (target: ShareTarget) => {
    if (!activeRecord) return;
    await persistNoteIfChanged();
    const message = buildMessage();
    await copyToClipboard(message);

    if (activeRecord.id) {
      await updateScanRecord(activeRecord.id, { sharedTarget: target });
      setActiveRecord({ ...activeRecord, sharedTarget: target });
    }

    const res = await sharePlainText(message, `Mã đơn ${activeRecord.code}`);
    if (res === 'unsupported') {
      const targetUrl =
        target === 'ZALO'
          ? getSafeExternalUrl(settings.zaloGroupUrl)
          : target === 'MESSENGER'
            ? getSafeExternalUrl(settings.messengerGroupUrl)
            : null;
      if (targetUrl) {
        onNotify('Đã sao chép mã đơn. Đang mở nhóm đã ghim...');
        const a = document.createElement('a');
        a.href = targetUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else {
        onNotify('Đã sao chép mã đơn vào bộ nhớ tạm để dán vào Zalo/Messenger.');
      }
    }
  };

  const handleScanNext = () => {
    setActiveRecord(null);
    setNoteDraft('');
    setPaused(false);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualCode.trim();
    if (!clean) return;
    setManualCode('');
    await handleRecognizedCode(clean, 'MANUAL');
  };

  const safeZaloUrl = getSafeExternalUrl(settings.zaloGroupUrl);
  const safeMessUrl = getSafeExternalUrl(settings.messengerGroupUrl);

  return (
    <div className="space-y-5">
      {!isOnline && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          Đang mất kết nối mạng. Vui lòng kết nối lại để lưu lượt quét lên máy chủ đúng tài khoản.
        </div>
      )}
      {showInAppWarning && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Bạn đang mở trong trình duyệt Zalo/Facebook. Hãy <strong>mở bằng Chrome hoặc Safari</strong> để dùng đầy đủ camera và cài ứng dụng PWA.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left column: Camera scanner */}
        <div className="space-y-4 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Quét mã vận đơn</h2>
                <p className="text-xs text-slate-500">
                  Hôm nay đã quét{' '}
                  <span className="font-mono font-semibold tabular-nums text-[#0F766E]">
                    {todayCount}
                  </span>{' '}
                  lượt · Hỗ trợ camera (vạch nhỏ/QR) &amp; máy quét USB/BT
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen((v) => !v)}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                <Keyboard className="h-4 w-4" />
                Nhập tay
              </button>
            </div>

            {manualOpen && (
              <form onSubmit={handleManualSubmit} className="mb-3 flex gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Nhập mã vận đơn (vd: SPXVN0492817364)"
                  autoFocus
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-[#0F766E] px-4 text-sm font-semibold text-white transition hover:bg-[#0D5F59] whitespace-nowrap shrink-0"
                >
                  Xác nhận
                </button>
              </form>
            )}

            <BarcodeScannerBox
              elementId="qr-reader-main"
              active={true}
              paused={paused}
              onTogglePause={() => {
                if (activeRecord && paused) {
                  handleScanNext();
                } else {
                  setPaused((p) => !p);
                }
              }}
              onScanSuccess={(code, format) => {
                void handleRecognizedCode(code, format);
              }}
              onManualEntryClick={() => setManualOpen(true)}
            />
          </div>

          {/* Quick pinned group links if configured */}
          {(safeZaloUrl || safeMessUrl) && (
            <div className="flex flex-wrap items-center gap-2.5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
              <span className="text-xs font-medium text-slate-500">Nhóm chat đã ghim</span>
              <div className="flex flex-wrap gap-2">
                {safeZaloUrl && (
                  <a
                    href={safeZaloUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0068FF]/10 px-3.5 text-xs font-semibold text-[#0068FF] transition hover:bg-[#0068FF]/15 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {settings.zaloGroupName || 'Nhóm Zalo'}
                  </a>
                )}
                {safeMessUrl && (
                  <a
                    href={safeMessUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0084FF]/10 px-3.5 text-xs font-semibold text-[#0084FF] transition hover:bg-[#0084FF]/15 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {settings.messengerGroupName || 'Nhóm Messenger'}
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right column: Result card + Recent scans */}
        <div className="space-y-4 lg:col-span-5">
          {activeRecord ? (
            <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-[#0F766E]/30">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#059669]">
                    Đã nhận diện · {activeRecord.barcodeFormat} · {formatTimeOnly(activeRecord.createdAt)}
                  </p>
                  <p className="mt-1 break-all font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900">
                    {activeRecord.code}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 transition hover:bg-slate-200"
                  title="Sao chép"
                  aria-label="Sao chép"
                >
                  {copiedJustNow ? (
                    <Check className="h-5 w-5 text-[#059669]" />
                  ) : (
                    <Copy className="h-5 w-5" />
                  )}
                </button>
              </div>

              <div className="mt-4">
                <label htmlFor="scan-note" className="block text-xs font-medium text-slate-600">
                  Ghi chú ngắn (tùy chọn)
                </label>
                <input
                  id="scan-note"
                  type="text"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onBlur={() => void persistNoteIfChanged()}
                  placeholder="Ví dụ: Hàng dễ vỡ, thiếu phụ kiện..."
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="mt-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <span className="font-medium text-slate-500">Nội dung gửi: </span>
                <span className="font-mono text-slate-800">{buildMessage()}</span>
              </div>

              {/* Share actions */}
              <div className="mt-4 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleShare('ZALO')}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#0068FF] px-3 text-sm font-semibold text-white transition hover:brightness-95 active:scale-[0.98]"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  Zalo
                </button>
                <button
                  type="button"
                  onClick={() => void handleShare('MESSENGER')}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#0084FF] px-3 text-sm font-semibold text-white transition hover:brightness-95 active:scale-[0.98]"
                >
                  <MessageCircle className="h-4 w-4 shrink-0" />
                  Mess
                </button>
                <button
                  type="button"
                  onClick={() => void handleShare('CHOOSER')}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 text-sm font-semibold text-white transition hover:bg-slate-900 active:scale-[0.98]"
                >
                  <Share2 className="h-4 w-4 shrink-0" />
                  Khác
                </button>
              </div>

              {/* Direct workflow shortcuts carrying the code */}
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    void persistNoteIfChanged();
                    onJumpToPacking(activeRecord.code);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-semibold text-[#0F766E] transition hover:bg-teal-100 whitespace-nowrap"
                >
                  <PackageCheck className="h-4 w-4 shrink-0" />
                  Lưu đóng gói
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void persistNoteIfChanged();
                    onJumpToReturn(activeRecord.code);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-[#D97706] transition hover:bg-amber-100 whitespace-nowrap"
                >
                  <Video className="h-4 w-4 shrink-0" />
                  Quay hoàn
                </button>
              </div>

              <button
                type="button"
                onClick={handleScanNext}
                className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-4 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98]"
              >
                <RotateCcw className="h-4 w-4" />
                Quét đơn tiếp
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E]">
                  <ScanLine className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Sẵn sàng nhận mã</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Đưa mã vạch hoặc QR trên phiếu gửi hàng vào khung ngắm. Ứng dụng tự phát tiếng bíp, sao chép theo mẫu tin nhắn và mở các nút chia sẻ nhanh Zalo/Messenger.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Recent scanned codes */}
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
            <h3 className="text-sm font-semibold text-slate-900">Quét gần đây</h3>
            {recentScans.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Chưa có mã vận đơn nào được quét.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {recentScans.map((rec) => (
                  <li key={rec.id ?? rec.createdAt} className="flex items-center justify-between gap-2 py-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveRecord(rec);
                        setNoteDraft(rec.note || '');
                        setPaused(true);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate font-mono text-sm font-semibold tabular-nums text-slate-900">
                        {rec.code}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {formatDateTime(rec.createdAt)}
                        {rec.note ? ` · ${rec.note}` : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await copyToClipboard(applyOrderTemplate(settings.orderTemplate, rec.code));
                        onNotify(`Đã sao chép: ${rec.code}`);
                      }}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      title="Sao chép"
                      aria-label={`Sao chép ${rec.code}`}
                    >
                      <Copy className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
