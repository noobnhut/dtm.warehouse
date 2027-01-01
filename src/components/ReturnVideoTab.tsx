import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Flashlight,
  FlashlightOff,
  Lock,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  Share2,
  Square,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { db } from '../db/database.ts';
import type { AppSettings, ScanRecord } from '../types/models.ts';
import {
  buildReturnVideoFilename,
  downloadBlob,
  formatBytes,
  formatDateTime,
  formatDuration,
  normalizeVideoMimeType,
  pickSupportedVideoMimeType,
} from '../utils/format.ts';
import {
  copyToClipboard,
  formatScanFormatLabel,
  playScanBeep,
  playSuccessChime,
  sendBrowserNotification,
  shareVideoFiles,
  triggerVibration,
} from '../utils/feedback.ts';
import { apiFetch } from '../utils/api.ts';
import { saveReturnRecordMetadata } from '../utils/sync.ts';
import { useHardwareScanner } from '../utils/useHardwareScanner.ts';
import { useOnlineStatus } from '../utils/useOnlineStatus.ts';
import { BarcodeScannerBox } from './BarcodeScannerBox.tsx';

interface ReturnVideoTabProps {
  settings: AppSettings;
  prefillCode: string;
  onPrefillConsumed: () => void;
  onPreviewVideo: (record: ScanRecord) => void;
  onOpenTwoTapShare: (record: ScanRecord) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function drawBurnInOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  code: string,
  nowTs: number
) {
  const scale = Math.max(0.65, Math.min(1.5, width / 1280));
  const pad = Math.round(24 * scale);
  const boxX = pad;
  const boxY = pad;
  const line1Font = Math.round(22 * scale);
  const line2Font = Math.round(26 * scale);
  const dateText = formatDateTime(nowTs);
  const badgeText = 'HÀNG HOÀN';
  const orderLine = `MÃ ĐƠN: ${code}`;

  ctx.save();
  ctx.font = `700 ${line1Font}px "Be Vietnam Pro", system-ui, sans-serif`;
  const badgeW = ctx.measureText(badgeText).width + 24 * scale;
  const dateW = ctx.measureText(dateText).width;
  const row1W = badgeW + 14 * scale + dateW;

  ctx.font = `700 ${line2Font}px "JetBrains Mono", monospace`;
  const row2W = ctx.measureText(orderLine).width;

  const boxW = Math.min(width - pad * 2, Math.max(row1W, row2W) + 34 * scale);
  const boxH = Math.round(98 * scale);
  const radius = Math.round(14 * scale);

  // Dark rounded translucent backdrop
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, radius);
  ctx.fill();

  // Line 1: Amber badge "HÀNG HOÀN"
  const badgeX = boxX + 16 * scale;
  const badgeY = boxY + 14 * scale;
  const badgeH = Math.round(32 * scale);
  ctx.fillStyle = '#D97706';
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, Math.round(8 * scale));
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(18 * scale)}px "Be Vietnam Pro", system-ui, sans-serif`;
  ctx.fillText(badgeText, badgeX + 12 * scale, badgeY + badgeH / 2 + 1);

  // Line 1: Timestamp
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `600 ${line1Font}px "JetBrains Mono", monospace`;
  ctx.fillText(dateText, badgeX + badgeW + 14 * scale, badgeY + badgeH / 2 + 1);

  // Line 2: Order code
  ctx.fillStyle = '#FDE68A';
  ctx.font = `700 ${line2Font}px "JetBrains Mono", monospace`;
  const maxTextW = boxW - 32 * scale;
  ctx.fillText(orderLine, badgeX, boxY + boxH - 24 * scale, maxTextW);

  ctx.restore();

  // Subtle bottom-right framing border marker
  void height;
}

export function ReturnVideoTab({
  settings,
  prefillCode,
  onPrefillConsumed,
  onPreviewVideo,
  onOpenTwoTapShare,
  onNotify,
}: ReturnVideoTabProps) {
  const isOnline = useOnlineStatus();
  const [inputCode, setInputCode] = useState('');
  const [lockedCode, setLockedCode] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [micEnabled, setMicEnabled] = useState(true);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveClock, setLiveClock] = useState(Date.now());
  const [completedRecord, setCompletedRecord] = useState<
    (ScanRecord & { duplicateToday?: boolean; duplicateAllTime?: boolean }) | null
  >(null);
  const [completedSize, setCompletedSize] = useState(0);
  const [completedLocalUrl, setCompletedLocalUrl] = useState<string | null>(null);
  const [showLocalPlayer, setShowLocalPlayer] = useState(false);
  const [dupInfo, setDupInfo] = useState<{
    duplicateToday: boolean;
    duplicateAllTime: boolean;
    todayCount: number;
    totalCount: number;
    matches: Array<{ id: number; createdByName?: string; createdByUsername?: string; createdAt: number }>;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const thumbnailRef = useRef<string | undefined>(undefined);
  const mimeTypeRef = useRef<string>('video/webm');
  const completedBlobRef = useRef<{ blob: Blob; filename: string; mimeType: string } | null>(null);

  useEffect(() => {
    return () => {
      if (completedLocalUrl) {
        URL.revokeObjectURL(completedLocalUrl);
      }
    };
  }, [completedLocalUrl]);

  useEffect(() => {
    if (prefillCode) {
      setInputCode(prefillCode);
      setLockedCode(prefillCode);
      setCompletedRecord(null);
      onPrefillConsumed();
    }
  }, [prefillCode, onPrefillConsumed]);

  const [checkingDup, setCheckingDup] = useState(false);

  const checkDuplicateClip = async (code: string, signal?: AbortSignal) => {
    const clean = code.trim();
    if (clean.length < 1) {
      setDupInfo(null);
      return null;
    }
    if (!navigator.onLine) {
      setDupInfo(null);
      return null;
    }
    try {
      const res = await apiFetch(
        `/api/scans/check-duplicate?code=${encodeURIComponent(clean)}&mode=UNBOXING_RETURN`,
        signal ? { signal } : undefined
      );
      if (!res.ok || signal?.aborted) return null;
      const data = (await res.json()) as {
        duplicateToday: boolean;
        duplicateAllTime: boolean;
        todayCount: number;
        totalCount: number;
        matches: Array<{ id: number; createdByName?: string; createdByUsername?: string; createdAt: number }>;
      };
      if (signal?.aborted) return null;
      if (data.duplicateAllTime) {
        setDupInfo(data);
        return data;
      }
      setDupInfo(null);
      return null;
    } catch {
      if (!signal?.aborted) setDupInfo(null);
      return null;
    }
  };

  useEffect(() => {
    const targetCode = lockedCode || inputCode;
    const clean = targetCode.trim();
    if (clean.length < 3) {
      setDupInfo(null);
      return;
    }
    const controller = new AbortController();
    const id = window.setTimeout(() => {
      void checkDuplicateClip(clean, controller.signal);
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(id);
    };
  }, [lockedCode, inputCode]);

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

  // Live clock tick when locked
  useEffect(() => {
    if (!lockedCode) return;
    const id = window.setInterval(() => setLiveClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lockedCode]);

  // Open camera when order code is locked & not viewing completion card
  useEffect(() => {
    if (!lockedCode || completedRecord) return;

    let cancelled = false;
    setCameraReady(false);
    setCameraError('');
    setTorchOn(false);
    setTorchSupported(false);

    const openCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Trình duyệt không hỗ trợ quay video hoặc chưa mở qua HTTPS.');
        return;
      }

      const targetW = settings.videoQuality === 'FHD_1080' ? 1920 : 1280;
      const targetH = settings.videoQuality === 'FHD_1080' ? 1080 : 720;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: targetW },
            height: { ideal: targetH },
          },
          audio: true,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const vTrack = stream.getVideoTracks()[0];
        if (vTrack && typeof vTrack.getCapabilities === 'function') {
          try {
            const caps = vTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
            if (caps.torch) setTorchSupported(true);
          } catch {
            // iOS fallback
          }
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          // Wait for loadedmetadata before reading videoWidth/videoHeight (iOS Safari rule)
          const onMeta = () => {
            if (cancelled) return;
            const canvas = canvasRef.current;
            if (canvas && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
              canvas.width = videoEl.videoWidth;
              canvas.height = videoEl.videoHeight;
            }
            setCameraReady(true);
          };
          videoEl.addEventListener('loadedmetadata', onMeta, { once: true });
          await videoEl.play().catch(() => {});
          if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
            onMeta();
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/audio|microphone/i.test(msg)) {
          // Try video-only if mic denied
          try {
            const vOnly = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: 'environment' }, width: { ideal: targetW }, height: { ideal: targetH } },
              audio: false,
            });
            if (cancelled) {
              vOnly.getTracks().forEach((t) => t.stop());
              return;
            }
            streamRef.current = vOnly;
            setMicEnabled(false);
            if (videoRef.current) {
              videoRef.current.srcObject = vOnly;
              await videoRef.current.play().catch(() => {});
              setCameraReady(true);
            }
            return;
          } catch {
            // fall through to error
          }
        }
        setCameraError('Không thể mở camera quay hoàn. Vui lòng kiểm tra quyền camera & micro.');
      }
    };

    void openCamera();

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [lockedCode, completedRecord, settings.videoQuality]);

  // Draw live video frame + burn-in label continuously onto canvas
  useEffect(() => {
    if (!cameraReady || !lockedCode || completedRecord) return;

    const renderLoop = () => {
      const videoEl = videoRef.current;
      const canvas = canvasRef.current;
      if (videoEl && canvas && videoEl.readyState >= 2) {
        const w = videoEl.videoWidth || canvas.width || 1280;
        const h = videoEl.videoHeight || canvas.height || 720;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, w, h);
          drawBurnInOverlay(ctx, w, h, lockedCode, Date.now());
        }
      }
      rafRef.current = requestAnimationFrame(renderLoop);
    };

    rafRef.current = requestAnimationFrame(renderLoop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [cameraReady, lockedCode, completedRecord]);

  // Toggle mic track live
  useEffect(() => {
    const stream = streamRef.current;
    if (!stream) return;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = micEnabled;
    });
  }, [micEnabled]);

  const handleLockCode = async (code: string, scanFormat?: string) => {
    if (!navigator.onLine) {
      onNotify('Cần kết nối mạng để kiểm tra trùng mã & lưu thông tin đơn hoàn.', 'warning');
      return;
    }
    const clean = code.trim();
    if (!clean) {
      onNotify('Vui lòng nhập hoặc quét mã đơn hoàn.', 'warning');
      return;
    }
    setInputCode(clean);
    setCheckingDup(true);
    try {
      const dup = await checkDuplicateClip(clean);
      if (dup?.duplicateAllTime) {
        playScanBeep(settings.soundEnabled);
        triggerVibration(settings.vibrationEnabled, [100, 60, 100]);
        onNotify(`Mã đơn hoàn ${clean} đã tồn tại. Không thể quay trùng.`, 'error');
        return;
      }
      setLockedCode(clean);
      setCompletedRecord(null);
      playScanBeep(settings.soundEnabled);
      triggerVibration(settings.vibrationEnabled, 50);
      if (scanFormat) {
        onNotify(`Quét ${formatScanFormatLabel(scanFormat)} thành công: ${clean}`, 'success');
      }
    } finally {
      setCheckingDup(false);
    }
  };

  // Support USB / Bluetooth HID barcode & QR scanners on Step 1
  useHardwareScanner({
    enabled: !lockedCode && !scannerOpen,
    onScan: (code) => {
      void handleLockCode(code, 'HARDWARE_SCANNER');
    },
  });

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleStartRecording = () => {
    const canvas = canvasRef.current;
    const stream = streamRef.current;
    if (!canvas || !stream || recording) return;

    if (typeof MediaRecorder === 'undefined') {
      onNotify('Trình duyệt không hỗ trợ ghi video trực tiếp (MediaRecorder).');
      return;
    }

    const mimeType = pickSupportedVideoMimeType();
    mimeTypeRef.current = mimeType || 'video/webm';

    // Capture a crisp thumbnail frame with burn-in label
    try {
      thumbnailRef.current = canvas.toDataURL('image/jpeg', 0.65);
    } catch {
      thumbnailRef.current = undefined;
    }

    const canvasStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    if (micEnabled) {
      tracks.push(...stream.getAudioTracks());
    }
    const combinedStream = new MediaStream(tracks);

    chunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: settings.videoQuality === 'FHD_1080' ? 3_500_000 : 2_000_000 })
        : new MediaRecorder(combinedStream);
    } catch {
      recorder = new MediaRecorder(combinedStream);
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
      const chunkMime = chunksRef.current.find((c) => c.type)?.type || '';
      const rawMime = recorder.mimeType || chunkMime || mimeTypeRef.current || 'video/webm';
      const canonicalMime = normalizeVideoMimeType(rawMime);
      const blob = new Blob(chunksRef.current, { type: canonicalMime });

      if (blob.size === 0) {
        setRecording(false);
        setElapsedSec(0);
        onNotify('Video quay chưa có dữ liệu (0 byte). Vui lòng thử quay lại.');
        return;
      }

      const createdAt = Date.now();
      const displayName = buildReturnVideoFilename(lockedCode, canonicalMime, createdAt);

      setRecording(false);
      setUploading(true);
      playSuccessChime(settings.soundEnabled);
      triggerVibration(settings.vibrationEnabled, [60, 40, 60]);

      // 1. Download video directly to user's device (do NOT upload to Supabase Storage)
      downloadBlob(blob, displayName);
      completedBlobRef.current = { blob, filename: displayName, mimeType: canonicalMime };
      setCompletedLocalUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setShowLocalPlayer(false);
      setCompletedSize(blob.size);

      onNotify(`Đã tải video về máy (${displayName}). Đang lưu mã đơn lên Supabase...`, 'info');
      try {
        // 2. Save metadata only (order code + recorder + recording time) to Supabase
        const res = await saveReturnRecordMetadata({
          code: lockedCode,
          displayName,
          mimeType: canonicalMime,
          durationSec,
          sizeBytes: blob.size,
          thumbnail: thumbnailRef.current,
        });

        if (!res.ok || !res.record) {
          setElapsedSec(0);
          if (res.duplicateBlocked) {
            void checkDuplicateClip(lockedCode);
          }
          playScanBeep(settings.soundEnabled);
          triggerVibration(settings.vibrationEnabled, [100, 60, 100]);
          onNotify(
            `Video đã tải về máy, nhưng chưa lưu được thông tin đơn: ${res.error || 'Lỗi không xác định.'}`,
            'warning'
          );
          return;
        }

        setCompletedRecord(res.record);
        playSuccessChime(settings.soundEnabled);
        triggerVibration(settings.vibrationEnabled, [80, 40, 80, 40, 100]);
        onNotify(`Đã tải video về máy & lưu đơn hoàn ${lockedCode}.`, 'success');
        sendBrowserNotification(
          'Đã quay xong video hoàn',
          `${lockedCode} · ${formatDuration(durationSec)} · Đã tải về máy`
        );
      } finally {
        setUploading(false);
      }
    };

    startTimeRef.current = Date.now();
    setElapsedSec(0);
    recorder.start(500);
    recorderRef.current = recorder;
    setRecording(true);
    triggerVibration(settings.vibrationEnabled, 45);

    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 500);
  };

  const handleStopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  };

  const handleDownloadCompleted = () => {
    const localFile = completedBlobRef.current;
    if (localFile) {
      downloadBlob(localFile.blob, localFile.filename);
      onNotify(`Đang tải lại video về máy: ${localFile.filename}`, 'info');
      return;
    }
    if (completedRecord?.hasServerVideo && completedRecord.serverId) {
      const a = document.createElement('a');
      a.href = completedRecord.videoUrl || `/api/scans/${completedRecord.serverId}/video?download=1`;
      a.download = completedRecord.videoDisplayName || `HOAN_${completedRecord.code}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      onNotify('Đang tải video...');
      return;
    }
    onNotify('Video đã được tải trực tiếp xuống thiết bị của bạn.');
  };

  const handleShareCompletedLocal = async () => {
    if (!completedRecord) return;
    const localFile = completedBlobRef.current;
    if (localFile) {
      const file = new File([localFile.blob], localFile.filename, {
        type: localFile.mimeType,
      });
      const result = await shareVideoFiles([file]);
      if (result === 'shared') {
        await copyToClipboard(completedRecord.code);
        onNotify(`Đã chia sẻ video & sao chép mã ${completedRecord.code}.`, 'success');
        return;
      }
      if (result === 'aborted') return;
    }
    if (completedRecord.hasServerVideo) {
      onOpenTwoTapShare(completedRecord);
      return;
    }
    await copyToClipboard(completedRecord.code);
    onNotify(
      `Đã sao chép mã đơn ${completedRecord.code}. Mở Zalo/Mess để đính kèm file vừa tải về máy.`,
      'info'
    );
  };

  const handleRecordNext = () => {
    completedBlobRef.current = null;
    setCompletedLocalUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setShowLocalPlayer(false);
    setCompletedRecord(null);
    setLockedCode('');
    setInputCode('');
    setDupInfo(null);
    setElapsedSec(0);
  };

  return (
    <div className="space-y-5">
      {/* Step 1: Lock return order code */}
      {!lockedCode ? (
        <div className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#D97706]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Bước 1: Khóa mã đơn hoàn</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Quét mã vạch kiện hoàn, nhập tay hoặc dùng mã gần nhất để in cố định nhãn &ldquo;HÀNG HOÀN&rdquo; và thời gian trực tiếp lên video.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleLockCode(inputCode);
            }}
            className="mt-5 space-y-3"
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                placeholder="Nhập mã vận đơn hàng hoàn..."
                className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-4 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#D97706] focus:outline-none"
              />
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setScannerOpen(true)}
                className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                title="Quét mã hoàn"
                aria-label="Quét mã hoàn bằng camera"
              >
                <Camera className="h-5 w-5" />
              </button>
            </div>

            {lastScannedCode && (
              <button
                type="button"
                onClick={() => void handleLockCode(lastScannedCode)}
                className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-semibold text-[#D97706] hover:underline"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Dùng mã gần nhất: <span className="font-mono">{lastScannedCode}</span>
              </button>
            )}

            {dupInfo && (
              <div className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-900 ring-1 ring-red-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0">
                  <p className="font-semibold">
                    Mã đơn hoàn đã trùng — không thể quay thêm
                  </p>
                  <p className="mt-0.5 text-[11px] text-red-800">
                    {dupInfo.duplicateToday
                      ? `Đã quay ${dupInfo.todayCount} clip hôm nay.`
                      : `Đã có ${dupInfo.totalCount} clip trước đó.`}
                    {dupInfo.matches[0]
                      ? ` Gần nhất: ${dupInfo.matches[0].createdByName || dupInfo.matches[0].createdByUsername || '—'} · ${formatDateTime(dupInfo.matches[0].createdAt)}`
                      : ''}
                  </p>
                </div>
              </div>
            )}

            {!isOnline && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 ring-1 ring-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  Đang mất kết nối mạng. Cần kết nối mạng để kiểm tra trùng mã và lưu mã đơn, người quay, thời gian quay.
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={!isOnline || checkingDup || Boolean(dupInfo)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] px-5 text-sm font-semibold text-white transition hover:bg-[#B45309] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              <Lock className="h-4 w-4" />
              {!isOnline
                ? 'Cần kết nối mạng để quay hoàn'
                : checkingDup
                  ? 'Đang kiểm tra trùng...'
                  : dupInfo
                    ? 'Mã đã trùng (không thể quay)'
                    : 'Khóa mã & Mở camera quay'}
            </button>
          </form>
        </div>
      ) : completedRecord ? (
        /* Completion Card */
        <div className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow-sm ring-1 ring-emerald-200">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-[#059669]">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#059669]">
                Đã tải video về máy &amp; lưu thông tin đơn hoàn
              </p>
              <h2 className="mt-0.5 truncate font-mono text-xl font-bold text-slate-900">
                {completedRecord.code}
              </h2>
              <p className="mt-1 truncate font-mono text-xs text-slate-500">
                {completedRecord.videoDisplayName}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Người quay:{' '}
                <strong className="font-semibold text-slate-900">
                  {completedRecord.createdByName || completedRecord.createdByUsername || '—'}
                </strong>
                {' · '}
                {formatDateTime(completedRecord.createdAt)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Thời lượng {formatDuration(completedRecord.videoDurationSec)} · {formatBytes(completedSize)} · Không lưu video trên Supabase
              </p>
            </div>
          </div>

          {(completedRecord.duplicateToday || completedRecord.duplicateAllTime) && (
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
              <span>
                {completedRecord.duplicateToday
                  ? 'Lưu ý: mã đơn này đã có clip quay hoàn khác trong hôm nay.'
                  : 'Lưu ý: mã đơn này đã từng có clip quay hoàn trước đó.'}
              </span>
            </div>
          )}

          {showLocalPlayer && completedLocalUrl ? (
            <div className="mt-4 overflow-hidden rounded-xl bg-slate-950">
              <video
                src={completedLocalUrl}
                controls
                playsInline
                autoPlay
                className="max-h-72 w-full object-contain"
              />
            </div>
          ) : completedRecord.videoThumbnail ? (
            <div className="mt-4 overflow-hidden rounded-xl bg-slate-900">
              <img
                src={completedRecord.videoThumbnail}
                alt={`Xem trước video hoàn ${completedRecord.code}`}
                className="max-h-72 w-full object-contain"
              />
            </div>
          ) : null}

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (completedLocalUrl) {
                  setShowLocalPlayer((v) => !v);
                } else {
                  onPreviewVideo(completedRecord);
                }
              }}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Play className="h-4 w-4" />
              {showLocalPlayer ? 'Ẩn video' : 'Xem lại'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCompleted}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Tải lại về máy
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleShareCompletedLocal()}
            className="mt-2.5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] px-4 text-sm font-semibold text-white transition hover:bg-[#B45309] active:scale-[0.98]"
          >
            <Share2 className="h-4 w-4" />
            Chia sẻ video / Sao chép mã
          </button>

          <button
            type="button"
            onClick={handleRecordNext}
            className="mt-2.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-slate-100 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-200"
          >
            <RotateCcw className="h-4 w-4" />
            Quay đơn hoàn tiếp
          </button>
        </div>
      ) : (
        /* Step 2: Live Camera Recorder with Canvas Burn-In Label */
        <div className="mx-auto max-w-3xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-amber-200">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#D97706]">
                HÀNG HOÀN · {formatDateTime(liveClock)}
              </p>
              <p className="truncate font-mono text-base font-bold text-slate-900">
                MÃ ĐƠN: {lockedCode}
              </p>
            </div>
            <button
              type="button"
              disabled={recording}
              onClick={() => setLockedCode('')}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-40 whitespace-nowrap"
            >
              <Unlock className="h-3.5 w-3.5" />
              Đổi mã
            </button>
          </div>

          {dupInfo && (
            <div className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-900 ring-1 ring-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <p>
                <span className="font-semibold">
                  Mã đơn hoàn này đã có clip — không thể quay trùng.
                </span>
                {dupInfo.matches[0]
                  ? ` Gần nhất: ${dupInfo.matches[0].createdByName || dupInfo.matches[0].createdByUsername || '—'} (${formatDateTime(dupInfo.matches[0].createdAt)}).`
                  : ''}
              </p>
            </div>
          )}

          <div className="relative overflow-hidden rounded-2xl bg-slate-950 shadow-lg">
            {/* Hidden source video element (playsInline & muted required for iOS Safari) */}
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="pointer-events-none absolute h-px w-px opacity-0"
            />

            {/* Live composited canvas with burn-in label */}
            <canvas
              ref={canvasRef}
              className="block max-h-[62dvh] min-h-[300px] w-full bg-slate-950 object-contain"
            />

            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950 text-white">
                <Video className="h-8 w-8 text-amber-400" />
                <p className="text-sm font-medium">Đang mở camera quay hoàn ({settings.videoQuality === 'FHD_1080' ? '1080p' : '720p'})...</p>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-white">
                <p className="max-w-sm text-sm text-slate-100">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => setLockedCode('')}
                  className="min-h-[44px] rounded-xl bg-white/15 px-4 text-sm font-semibold text-white hover:bg-white/25"
                >
                  Quay lại bước 1
                </button>
              </div>
            )}

            {/* Recording timer badge */}
            {recording && (
              <div className="absolute right-4 top-4 flex items-center gap-2 rounded-xl bg-red-600 px-3 py-1.5 font-mono text-xs font-bold tabular-nums text-white shadow">
                <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                REC {formatDuration(elapsedSec)}
              </div>
            )}

            {/* Controls bar */}
            {cameraReady && (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 px-4 py-3.5 text-white">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMicEnabled((v) => !v)}
                    className={`flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                      micEnabled ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-red-600/90 text-white'
                    }`}
                  >
                    {micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                    {micEnabled ? 'Mic bật' : 'Mic tắt'}
                  </button>
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={handleToggleTorch}
                      className={`flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                        torchOn ? 'bg-amber-400 text-slate-950' : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {torchOn ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}
                      {torchOn ? 'Tắt đèn' : 'Đèn'}
                    </button>
                  )}
                </div>

                {recording ? (
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="flex min-h-[48px] items-center gap-2 rounded-xl bg-red-600 px-6 text-sm font-bold text-white transition hover:bg-red-700 active:scale-[0.98]"
                  >
                    <Square className="h-4 w-4 fill-current" />
                    Dừng &amp; Tải về máy
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!isOnline || uploading || Boolean(dupInfo)}
                    onClick={handleStartRecording}
                    className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#D97706] px-6 text-sm font-bold text-white transition hover:bg-[#B45309] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-600 disabled:text-slate-300"
                  >
                    <Video className="h-4 w-4" />
                    {uploading
                      ? 'Đang tải về & lưu mã đơn...'
                      : !isOnline
                        ? 'Mất kết nối mạng'
                        : dupInfo
                          ? 'Mã đã trùng'
                          : 'Bắt đầu quay'}
                  </button>
                )}
              </div>
            )}
          </div>
          <p className="text-center text-xs text-slate-500">
            Video tải trực tiếp về máy sau khi dừng; Supabase chỉ lưu mã đơn, người quay và thời gian quay.
          </p>
        </div>
      )}

      {/* Barcode scanner modal for Step 1 */}
      {scannerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Quét mã đơn hàng hoàn</h3>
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
              elementId="qr-reader-return"
              active={scannerOpen}
              compact
              onScanSuccess={(code, format) => {
                setScannerOpen(false);
                void handleLockCode(code, format);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
