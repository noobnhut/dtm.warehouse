import { useEffect, useState } from 'react';
import { Download, Lock, Share2, X } from 'lucide-react';
import type { ScanRecord } from '../types/models.ts';
import { formatBytes, formatDateTime, formatDuration } from '../utils/format.ts';

interface VideoPlayerModalProps {
  record: ScanRecord | null;
  isManager: boolean;
  currentUserId: number;
  onClose: () => void;
  onShare: (record: ScanRecord) => void;
  onNotify: (msg: string) => void;
}

export function VideoPlayerModal({
  record,
  isManager,
  currentUserId,
  onClose,
  onShare,
  onNotify,
}: VideoPlayerModalProps) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [blobSize, setBlobSize] = useState<number>(0);
  const [missing, setMissing] = useState(false);
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    if (!record) {
      setVideoUrl(null);
      setMissing(false);
      setForbidden(false);
      return;
    }

    const isOwner = record.createdByUserId != null && record.createdByUserId === currentUserId;
    const allowed =
      typeof record.canAccessVideo === 'boolean' ? record.canAccessVideo : isManager || isOwner;

    if (!allowed) {
      setVideoUrl(null);
      setMissing(false);
      setForbidden(true);
      return;
    }

    setForbidden(false);
    setBlobSize(record.videoSizeBytes ?? 0);

    // Stream exclusively from authoritative authenticated server endpoint
    if (record.hasServerVideo && record.serverId) {
      setMissing(false);
      setVideoUrl(record.videoUrl || `/api/scans/${record.serverId}/video`);
      return;
    }

    setVideoUrl(null);
    setMissing(true);
  }, [record, isManager, currentUserId]);

  if (!record) return null;

  const canPlayOrDownload = Boolean(videoUrl) && !forbidden && !missing;

  const handleDownload = () => {
    if (!record.hasServerVideo || !record.serverId) {
      onNotify('Video không còn khả dụng trên máy chủ.');
      return;
    }
    const a = document.createElement('a');
    a.href = record.videoUrl || `/api/scans/${record.serverId}/video?download=1`;
    a.download = record.videoDisplayName || `HOAN_${record.code}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify('Đang tải video từ máy chủ...');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate font-mono text-base font-semibold text-slate-900">{record.code}</h3>
            <p className="truncate text-xs text-slate-500">
              {formatDateTime(record.createdAt)} · {formatDuration(record.videoDurationSec)}
              {blobSize > 0 ? ` · ${formatBytes(blobSize)}` : ''}
            </p>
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

        <div className="bg-slate-950">
          {forbidden ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 px-6 text-center text-white">
              <Lock className="h-7 w-7 text-amber-400" />
              <p className="text-sm font-medium">Bạn không có quyền xem clip này.</p>
              <p className="text-xs text-slate-400">
                Chỉ quản lý hoặc chính người đã quay clip mới được phép xem và tải xuống.
              </p>
            </div>
          ) : videoUrl ? (
            <video
              src={videoUrl}
              controls
              playsInline
              onError={() => {
                setMissing(true);
                setVideoUrl(null);
              }}
              className="mx-auto max-h-[60dvh] w-full bg-black object-contain"
            />
          ) : missing ? (
            <div className="flex h-64 flex-col items-center justify-center px-6 text-center text-white">
              <p className="text-sm font-medium">
                {record.hasServerVideo
                  ? 'Không tìm thấy tệp video trên Supabase.'
                  : 'Video đã được tải trực tiếp xuống thiết bị của người quay.'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Người quay: {record.createdByName || record.createdByUsername || '—'} · Tên tệp:{' '}
                {record.videoDisplayName || '—'}
              </p>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-slate-400">
              Đang tải video...
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="min-w-0 truncate font-mono text-xs text-slate-500">
            {record.videoDisplayName || '—'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canPlayOrDownload}
              onClick={() => void handleDownload()}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Tải xuống
            </button>
            <button
              type="button"
              disabled={!canPlayOrDownload}
              onClick={() => {
                onClose();
                onShare(record);
              }}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#D97706] px-4 py-2 text-sm font-semibold text-white hover:bg-[#B45309] disabled:opacity-50"
            >
              <Share2 className="h-4 w-4" />
              Gửi Zalo / Mess
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
