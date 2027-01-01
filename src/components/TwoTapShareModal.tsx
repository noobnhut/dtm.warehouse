import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  MessageSquare,
  Send,
  Video,
  X,
} from 'lucide-react';
import type { ShareQueueItem } from '../types/models.ts';
import {
  copyToClipboard,
  isVideoAlreadySent,
  mergeSharedTarget,
  sharePlainText,
  shareVideoFiles,
} from '../utils/feedback.ts';
import { downloadBlob } from '../utils/format.ts';
import { updateScanRecord } from '../utils/sync.ts';

interface TwoTapShareModalProps {
  open: boolean;
  items: ShareQueueItem[];
  combinedMode?: boolean;
  onClose: () => void;
  onMarkedSent?: (scanIds: number[], target: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function getSentBadgeText(target: string | undefined): string {
  const t = (target || '').toUpperCase();
  if (t === 'BOTH') return 'Đã gửi Zalo & Mess';
  if (t === 'ZALO') return 'Đã gửi Zalo';
  if (t === 'MESSENGER') return 'Đã gửi Messenger';
  if (t === 'CHOOSER') return 'Đã gửi';
  return '';
}

export function TwoTapShareModal({
  open,
  items,
  combinedMode = false,
  onClose,
  onMarkedSent,
  onNotify,
}: TwoTapShareModalProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [step, setStep] = useState<1 | 2 | 'done'>(1);
  const [messageText, setMessageText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fallbackNote, setFallbackNote] = useState('');
  const [localTargets, setLocalTargets] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!open || items.length === 0) return;
    setCurrentIndex(0);
    setStep(1);
    setFallbackNote('');

    const initMap: Record<number, string> = {};
    for (const item of items) {
      if (item.scanId !== undefined) {
        initMap[item.scanId] = item.sharedTarget || '';
      }
    }
    setLocalTargets(initMap);

    if (combinedMode) {
      const combined = items
        .map((item, idx) => `Video ${idx + 1}: ${item.code}\n${item.message}`)
        .join('\n\n');
      setMessageText(combined);
    } else {
      setMessageText(items[0].message);
    }
  }, [open, items, combinedMode]);

  if (!open || items.length === 0) return null;

  const activeQueue = combinedMode ? items : [items[currentIndex] ?? items[0]];
  const totalSteps = combinedMode ? 1 : items.length;
  const currentItem = items[currentIndex] ?? items[0];

  const getItemTarget = (entry: ShareQueueItem) =>
    entry.scanId !== undefined ? (localTargets[entry.scanId] ?? entry.sharedTarget ?? '') : (entry.sharedTarget ?? '');

  const alreadySentCount = activeQueue.filter((entry) => isVideoAlreadySent(getItemTarget(entry))).length;

  const persistSentTarget = async (
    entries: ShareQueueItem[],
    channel: 'ZALO' | 'MESSENGER' | 'CHOOSER',
    silent = false
  ) => {
    const updatedIds: number[] = [];
    let lastTarget = channel as string;
    const nextMap = { ...localTargets };

    for (const entry of entries) {
      if (entry.scanId === undefined) continue;
      const merged = mergeSharedTarget(getItemTarget(entry), channel);
      const res = await updateScanRecord(entry.scanId, { sharedTarget: merged });
      if (res.ok) {
        nextMap[entry.scanId] = merged;
        updatedIds.push(entry.scanId);
        lastTarget = merged;
      }
    }

    if (updatedIds.length > 0) {
      setLocalTargets(nextMap);
      onMarkedSent?.(updatedIds, lastTarget);
      if (!silent) {
        const label =
          channel === 'ZALO' ? 'Zalo' : channel === 'MESSENGER' ? 'Messenger' : 'đã gửi';
        onNotify(
          `Đã đánh dấu ${updatedIds.length} video gửi qua ${label}.`,
          'success'
        );
      }
    } else if (!silent) {
      onNotify('Không lưu được trạng thái đánh dấu trên máy chủ.', 'error');
    }
  };

  const resolveEntryFile = async (entry: ShareQueueItem): Promise<File | null> => {
    if (entry.serverId || entry.videoUrl) {
      const url = entry.videoUrl || `/api/scans/${entry.serverId}/video?download=1`;
      try {
        const isSameOrigin = url.startsWith('/') || url.startsWith(window.location.origin);
        const res = await fetch(url, isSameOrigin ? { credentials: 'include' } : undefined);
        if (!res.ok) return null;
        const blob = await res.blob();
        const lowerName = (entry.displayName || '').toLowerCase();
        const extFallback = lowerName.endsWith('.mov')
          ? 'video/quicktime'
          : lowerName.endsWith('.webm')
            ? 'video/webm'
            : 'video/mp4';
        const fileType = blob.type || entry.mimeType || extFallback;
        return new File([blob], entry.displayName, { type: fileType });
      } catch {
        return null;
      }
    }
    return null;
  };

  const handleTap1SendVideo = async () => {
    setBusy(true);
    setFallbackNote('');
    try {
      await copyToClipboard(messageText);

      const files: File[] = [];
      for (const entry of activeQueue) {
        const file = await resolveEntryFile(entry);
        if (file) files.push(file);
      }

      if (files.length === 0) {
        onNotify('Không tải được tệp video từ máy chủ hoặc bạn không có quyền truy cập.', 'error');
        setBusy(false);
        return;
      }

      const result = await shareVideoFiles(files);
      if (result === 'shared') {
        await persistSentTarget(activeQueue, 'CHOOSER', true);
        setStep(2);
        onNotify('Đã gửi video. Hãy chọn Zalo/Mess bên dưới để đánh dấu kênh & gửi mã đơn.', 'success');
      } else if (result === 'unsupported') {
        for (const f of files) {
          downloadBlob(f, f.name);
        }
        setFallbackNote(
          'Trình duyệt này chưa hỗ trợ chia sẻ tệp trực tiếp nên video đã được tải về máy. Sau khi gửi thủ công, hãy đánh dấu Zalo/Messenger bên dưới.'
        );
        setStep(2);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTap2SendText = async () => {
    setBusy(true);
    try {
      await copyToClipboard(messageText);
      const result = await sharePlainText(messageText, 'Mã đơn hoàn');
      if (result === 'aborted') {
        setBusy(false);
        return;
      }
      if (result === 'unsupported') {
        onNotify('Đã sao chép tin nhắn mã đơn vào bộ nhớ tạm.', 'info');
      } else {
        onNotify('Đã gửi tin nhắn mã đơn.', 'success');
      }

      if (!combinedMode && currentIndex < items.length - 1) {
        const nextIdx = currentIndex + 1;
        setCurrentIndex(nextIdx);
        setMessageText(items[nextIdx].message);
        setStep(1);
        setFallbackNote('');
      } else {
        setStep('done');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCurrent = () => {
    let ok = false;
    for (const entry of activeQueue) {
      if (entry.serverId) {
        const a = document.createElement('a');
        a.href = entry.videoUrl || `/api/scans/${entry.serverId}/video?download=1`;
        a.download = entry.displayName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        ok = true;
      }
    }
    onNotify(ok ? 'Đang tải video về máy.' : 'Không tìm thấy tệp video khả dụng trên máy chủ.', ok ? 'info' : 'error');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-2xl">
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900">
              {step === 'done'
                ? 'Đã gửi xong toàn bộ video'
                : combinedMode
                  ? `Gửi gộp ${items.length} video (2 chạm)`
                  : `Gửi video ${currentIndex + 1}/${totalSteps} (2 chạm)`}
            </h3>
            {step !== 'done' && (
              <p className="mt-1 truncate font-mono text-xs text-slate-500">
                {combinedMode
                  ? items.map((i) => i.code).join(' · ')
                  : `${currentItem.code} · ${currentItem.displayName}`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 'done' ? (
          <div className="mt-6 flex flex-col items-center py-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-[#059669]">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <p className="mt-4 text-sm text-slate-600">
              Tất cả video và tin nhắn mã đơn đã được chuyển sang ứng dụng chia sẻ.
            </p>
            <div className="mt-4 flex w-full gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void persistSentTarget(items, 'ZALO')}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Đánh dấu Zalo
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void persistSentTarget(items, 'MESSENGER')}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Đánh dấu Mess
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 min-h-[48px] w-full rounded-xl bg-[#0F766E] py-3 text-sm font-semibold text-white transition hover:bg-[#0D5F59]"
            >
              Hoàn tất
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            {alreadySentCount > 0 && (
              <div className="flex items-start gap-2 rounded-xl bg-blue-50 p-3 text-xs font-medium text-blue-900 ring-1 ring-blue-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                <span>
                  {combinedMode
                    ? `Có ${alreadySentCount}/${activeQueue.length} video đã được đánh dấu gửi trước đó. Kiểm tra lại để tránh gửi trùng.`
                    : `Video này đã được đánh dấu (${getSentBadgeText(getItemTarget(currentItem))}). Kiểm tra trước khi gửi lại.`}
                </span>
              </div>
            )}

            <p className="rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              Zalo và Messenger tự cắt phần chữ khi gửi kèm video. Gửi video trước rồi gửi tin nhắn mã đơn riêng để nhận đủ 100%.
            </p>

            {fallbackNote && (
              <p className="rounded-xl bg-slate-100 p-3 text-xs leading-relaxed text-slate-700">
                {fallbackNote}
              </p>
            )}

            {/* Step 1: Video */}
            <div className={`rounded-2xl border p-4 transition ${step === 1 ? 'border-[#0F766E] bg-teal-50/40' : 'border-slate-200 bg-slate-50/70'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  1. Gửi video ({activeQueue.length} tệp)
                </span>
                {step === 2 && (
                  <span className="text-xs font-semibold text-[#059669]">Đã xong bước 1</span>
                )}
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleTap1SendVideo}
                  className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-60 ${
                    step === 1 ? 'bg-[#0F766E] hover:bg-[#0D5F59]' : 'bg-slate-600 hover:bg-slate-700'
                  }`}
                >
                  <Video className="h-4 w-4 shrink-0" />
                  {step === 1 ? '1. Gửi video sang Zalo / Mess' : 'Gửi lại video'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCurrent}
                  className="flex min-h-[48px] w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  title="Tải video về máy"
                  aria-label="Tải video về máy"
                >
                  <Download className="h-4 w-4" />
                </button>
              </div>

              {/* Quick mark channel sent */}
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void persistSentTarget(activeQueue, 'ZALO')}
                  className={`flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition ${
                    activeQueue.every((e) => ['ZALO', 'BOTH'].includes(getItemTarget(e).toUpperCase()))
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-blue-700 ring-1 ring-blue-200 hover:bg-blue-50'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đã gửi Zalo
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void persistSentTarget(activeQueue, 'MESSENGER')}
                  className={`flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition ${
                    activeQueue.every((e) => ['MESSENGER', 'BOTH'].includes(getItemTarget(e).toUpperCase()))
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đã gửi Mess
                </button>
              </div>
            </div>

            {/* Step 2: Text message */}
            <div className={`rounded-2xl border p-4 transition ${step === 2 ? 'border-[#D97706] bg-amber-50/60' : 'border-slate-200 bg-white'}`}>
              <label htmlFor="two-tap-message" className="block text-sm font-semibold text-slate-900">
                2. Gửi tin nhắn mã đơn
              </label>
              <textarea
                id="two-tap-message"
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                rows={combinedMode ? 4 : 2}
                className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#D97706] focus:outline-none"
              />
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={busy || !messageText.trim()}
                  onClick={handleTap2SendText}
                  className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-60 ${
                    step === 2 ? 'bg-[#D97706] hover:bg-[#B45309]' : 'bg-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {step === 2 ? <Send className="h-4 w-4 shrink-0" /> : <MessageSquare className="h-4 w-4 shrink-0" />}
                  {step === 2 ? '2. Gửi tin nhắn mã đơn' : 'Gửi tin nhắn trước'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await copyToClipboard(messageText);
                    onNotify('Đã sao chép nội dung tin nhắn.', 'info');
                  }}
                  className="flex min-h-[48px] w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  title="Sao chép tin nhắn"
                  aria-label="Sao chép tin nhắn"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
