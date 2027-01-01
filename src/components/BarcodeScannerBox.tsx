import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  Flashlight,
  FlashlightOff,
  Keyboard,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  ScanBarcode,
  ZoomIn,
} from 'lucide-react';

interface BarcodeScannerBoxProps {
  elementId: string;
  active: boolean;
  paused?: boolean;
  onTogglePause?: () => void;
  onScanSuccess: (code: string, format: string) => void;
  onManualEntryClick?: () => void;
  compact?: boolean;
}

type ScanFocusMode = 'auto' | 'small_barcode' | 'qr';

const ALL_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.PDF_417,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
  Html5QrcodeSupportedFormats.CODABAR,
];

interface ZoomCap {
  min: number;
  max: number;
  step: number;
}

export function BarcodeScannerBox({
  elementId,
  active,
  paused = false,
  onTogglePause,
  onScanSuccess,
  onManualEntryClick,
  compact = false,
}: BarcodeScannerBoxProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const callbackRef = useRef(onScanSuccess);
  callbackRef.current = onScanSuccess;

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'running' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [zoomCap, setZoomCap] = useState<ZoomCap | null>(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [focusMode, setFocusMode] = useState<ScanFocusMode>('auto');
  const [retryToken, setRetryToken] = useState(0);

  const getVideoTrack = (): MediaStreamTrack | null => {
    const videoEl = document.querySelector(`#${elementId} video`) as HTMLVideoElement | null;
    const stream = videoEl?.srcObject as MediaStream | null;
    return stream?.getVideoTracks?.()[0] ?? null;
  };

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    const container = document.getElementById(elementId);
    if (!container) return;

    const startScanner = async () => {
      setCameraState('starting');
      setErrorMsg('');
      setTorchOn(false);
      setTorchSupported(false);
      setZoomCap(null);
      setZoomValue(1);

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        if (!cancelled) {
          setCameraState('error');
          setErrorMsg('Trình duyệt không hỗ trợ camera hoặc chưa mở qua HTTPS.');
        }
        return;
      }

      const createScanner = () =>
        new Html5Qrcode(elementId, {
          formatsToSupport: ALL_FORMATS,
          experimentalFeatures: {
            // Hardware-accelerated decoding dramatically improves speed & tiny barcode readability
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });

      const baseScanConfig = {
        fps: 18,
        disableFlip: false,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          // Wide + tall enough to read both tiny 1D shipping barcodes and square QR codes
          const w = Math.max(200, Math.floor(Math.min(viewfinderWidth * 0.9, 440)));
          const h = Math.max(150, Math.floor(Math.min(viewfinderHeight * 0.68, 280)));
          return { width: w, height: h };
        },
        aspectRatio: compact ? 1.333 : 1.0,
      };

      const onDecoded = (decodedText: string, result: { result?: { format?: { formatName?: string } } }) => {
        const clean = decodedText.trim();
        if (!clean) return;
        const formatName = result?.result?.format?.formatName || 'BARCODE';
        callbackRef.current(clean, formatName);
      };

      const cleanupInstance = async (inst: Html5Qrcode | null) => {
        if (!inst) return;
        if (inst.isScanning) {
          await inst.stop().catch(() => {});
        }
        try {
          inst.clear();
        } catch {
          // ignore clear errors
        }
      };

      const isFatalPermissionError = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return /Permission|NotAllowed|denied/i.test(msg);
      };

      const tryStart = async (
        cameraIdOrConfig: string | { facingMode: 'environment' | 'user' },
        videoConstraints?: MediaTrackConstraints
      ): Promise<Html5Qrcode> => {
        const inst = createScanner();
        scannerRef.current = inst;
        try {
          await inst.start(
            cameraIdOrConfig,
            videoConstraints ? { ...baseScanConfig, videoConstraints } : baseScanConfig,
            onDecoded,
            () => {}
          );
          return inst;
        } catch (err) {
          await cleanupInstance(inst);
          if (scannerRef.current === inst) {
            scannerRef.current = null;
          }
          throw err;
        }
      };

      try {
        let activeInstance: Html5Qrcode | null = null;
        let lastError: unknown = null;

        // 1. Prefer Full HD rear camera via videoConstraints (valid html5-qrcode API; no hard min that breaks older webcams)
        try {
          activeInstance = await tryStart(
            { facingMode: 'environment' },
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            }
          );
        } catch (err) {
          lastError = err;
          if (cancelled || isFatalPermissionError(err)) throw err;
        }

        // 2. Fallback to standard rear camera config
        if (!activeInstance && !cancelled) {
          try {
            activeInstance = await tryStart({ facingMode: 'environment' });
          } catch (err) {
            lastError = err;
            if (cancelled || isFatalPermissionError(err)) throw err;
          }
        }

        // 3. Fallback to enumerated device (covers laptops/desktops with front-only or USB cameras)
        if (!activeInstance && !cancelled) {
          try {
            const cameras = await Html5Qrcode.getCameras();
            if (cameras.length > 0) {
              const preferred =
                cameras.find((cam) => /back|rear|environment|sau/i.test(cam.label)) ?? cameras[0];
              activeInstance = await tryStart(preferred.id);
            } else if (lastError) {
              throw lastError;
            }
          } catch (err) {
            lastError = err;
            if (cancelled) return;
          }
        }

        if (!activeInstance) {
          throw lastError ?? new Error('Unable to start camera');
        }

        if (cancelled) {
          await cleanupInstance(activeInstance);
          return;
        }

        setCameraState('running');

        // Probe torch, zoom, and enable continuous autofocus for crisp close-up scanning
        window.setTimeout(() => {
          if (cancelled) return;
          try {
            const track = getVideoTrack();
            if (!track || typeof track.getCapabilities !== 'function') return;
            const caps = track.getCapabilities() as MediaTrackCapabilities & {
              torch?: boolean;
              zoom?: { min?: number; max?: number; step?: number };
              focusMode?: string[];
            };

            if (caps.torch) {
              setTorchSupported(true);
            }
            if (caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
              const min = typeof caps.zoom.min === 'number' ? caps.zoom.min : 1;
              const max = Math.min(caps.zoom.max, 4);
              const step = typeof caps.zoom.step === 'number' && caps.zoom.step > 0 ? caps.zoom.step : 0.1;
              setZoomCap({ min, max, step });
              setZoomValue(min);
            }
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              void track
                .applyConstraints({
                  advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
                })
                .catch(() => {});
            }
          } catch {
            // Safari / older browsers may throw on getCapabilities
          }
        }, 300);
      } catch (err) {
        if (cancelled) return;
        setCameraState('error');
        const msg = err instanceof Error ? err.message : String(err);
        if (/Permission|NotAllowed|denied/i.test(msg)) {
          setErrorMsg('Chưa được cấp quyền camera. Hãy cho phép camera hoặc dùng Nhập tay.');
        } else if (/NotFound|Requested device/i.test(msg)) {
          setErrorMsg('Không tìm thấy camera trên thiết bị này.');
        } else if (/NotReadable|TrackStart|in use|busy/i.test(msg)) {
          setErrorMsg('Camera đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi nhấn Thử lại.');
        } else {
          setErrorMsg('Không mở được camera. Vui lòng thử lại hoặc dùng Nhập tay.');
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      const inst = scannerRef.current;
      scannerRef.current = null;
      if (inst) {
        const stopPromise = inst.isScanning ? inst.stop() : Promise.resolve();
        void stopPromise
          .catch(() => {})
          .finally(() => {
            try {
              inst.clear();
            } catch {
              // ignore clear errors
            }
          });
      }
    };
  }, [active, elementId, compact, retryToken]);

  // Pause / resume stream without tearing down camera permission
  useEffect(() => {
    const inst = scannerRef.current;
    if (!inst || cameraState !== 'running') return;
    try {
      if (paused) {
        inst.pause(true);
      } else {
        inst.resume();
      }
    } catch {
      // Ignore invalid state transitions
    }
  }, [paused, cameraState]);

  const applyZoom = async (target: number) => {
    if (!zoomCap) return;
    const clamped = Math.max(zoomCap.min, Math.min(zoomCap.max, target));
    try {
      const track = getVideoTrack();
      if (!track) return;
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
      });
      setZoomValue(clamped);
    } catch {
      // Ignore unsupported zoom constraint errors
    }
  };

  const handleSelectMode = (mode: ScanFocusMode) => {
    setFocusMode(mode);
    if (!zoomCap) return;
    if (mode === 'small_barcode') {
      void applyZoom(Math.min(zoomCap.max, 2));
    } else if (mode === 'auto') {
      void applyZoom(zoomCap.min);
    }
  };

  const handleToggleTorch = async () => {
    const next = !torchOn;
    try {
      const track = getVideoTrack();
      if (!track) return;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  return (
    <div className="relative w-full overflow-hidden rounded-2xl bg-slate-900">
      <div
        id={elementId}
        className={`w-full ${compact ? 'min-h-[240px]' : 'min-h-[300px] sm:min-h-[340px]'} bg-slate-900`}
      />

      {/* Quick mode pills at top */}
      {cameraState === 'running' && !paused && (
        <div className="absolute inset-x-0 top-0 flex items-center justify-center gap-1.5 bg-gradient-to-b from-black/70 to-transparent px-3 pb-6 pt-3">
          <button
            type="button"
            onClick={() => handleSelectMode('auto')}
            className={`flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold backdrop-blur-sm transition whitespace-nowrap ${
              focusMode === 'auto'
                ? 'bg-white text-slate-900 shadow'
                : 'bg-black/40 text-white/90 hover:bg-black/60'
            }`}
          >
            Tự động
          </button>
          <button
            type="button"
            onClick={() => handleSelectMode('small_barcode')}
            className={`flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold backdrop-blur-sm transition whitespace-nowrap ${
              focusMode === 'small_barcode'
                ? 'bg-amber-400 text-slate-950 shadow'
                : 'bg-black/40 text-white/90 hover:bg-black/60'
            }`}
          >
            <ScanBarcode className="h-3.5 w-3.5" />
            Mã nhỏ{zoomCap ? ' (2x)' : ''}
          </button>
          <button
            type="button"
            onClick={() => handleSelectMode('qr')}
            className={`flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold backdrop-blur-sm transition whitespace-nowrap ${
              focusMode === 'qr'
                ? 'bg-teal-400 text-slate-950 shadow'
                : 'bg-black/40 text-white/90 hover:bg-black/60'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            QR
          </button>
        </div>
      )}

      {/* Scanning reticle overlay adapted to focus mode */}
      {cameraState === 'running' && !paused && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className={`relative transition-all duration-200 ${
              focusMode === 'qr'
                ? 'h-44 w-44'
                : focusMode === 'small_barcode'
                  ? 'h-24 w-[84%] max-w-[340px]'
                  : 'h-36 w-[80%] max-w-[320px]'
            }`}
          >
            <div className="absolute left-0 top-0 h-6 w-6 rounded-tl-xl border-l-[3px] border-t-[3px] border-white" />
            <div className="absolute right-0 top-0 h-6 w-6 rounded-tr-xl border-r-[3px] border-t-[3px] border-white" />
            <div className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-xl border-b-[3px] border-l-[3px] border-white" />
            <div className="absolute bottom-0 right-0 h-6 w-6 rounded-br-xl border-b-[3px] border-r-[3px] border-white" />
            <div className="animate-scan-beam absolute inset-x-3 top-1/2 h-0.5 bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]" />
          </div>
        </div>
      )}

      {/* Paused overlay */}
      {cameraState === 'running' && paused && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/60 p-4 text-center text-white backdrop-blur-[2px]">
          <p className="text-sm font-semibold">Camera đang tạm dừng</p>
          <p className="mt-1 text-xs text-slate-300">Tránh quét trùng mã đang xử lý</p>
          {onTogglePause && (
            <button
              type="button"
              onClick={onTogglePause}
              className="mt-3 flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98]"
            >
              <Play className="h-4 w-4" />
              Tiếp tục quét
            </button>
          )}
        </div>
      )}

      {/* Starting state */}
      {cameraState === 'starting' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900 p-6 text-center text-white">
          <Camera className="h-8 w-8 text-teal-400" />
          <p className="text-sm font-medium">Đang mở camera độ nét cao...</p>
          <p className="text-xs text-slate-400">Hỗ trợ mã vạch nhỏ, QR, CODE-128, EAN-13 &amp; máy quét USB/BT</p>
        </div>
      )}

      {/* Error / permission fallback */}
      {cameraState === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900 p-6 text-center text-white">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10">
            <Camera className="h-6 w-6 text-amber-400" />
          </div>
          <p className="max-w-xs text-sm font-medium text-slate-100">{errorMsg}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetryToken((v) => v + 1)}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/25"
            >
              <RefreshCw className="h-4 w-4" />
              Thử lại
            </button>
            {onManualEntryClick && (
              <button
                type="button"
                onClick={onManualEntryClick}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0D5F59]"
              >
                <Keyboard className="h-4 w-4" />
                Nhập tay
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bottom control bar over camera (including zoom slider for small barcodes) */}
      {cameraState === 'running' && (
        <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-3 pt-8">
          {zoomCap && !paused && (
            <div className="flex items-center gap-2 px-1">
              <ZoomIn className="h-4 w-4 shrink-0 text-amber-300" />
              <input
                type="range"
                min={zoomCap.min}
                max={zoomCap.max}
                step={zoomCap.step}
                value={zoomValue}
                onChange={(e) => void applyZoom(Number(e.target.value))}
                aria-label="Phóng to camera để quét mã nhỏ"
                className="h-1.5 flex-1 cursor-pointer accent-amber-400"
              />
              <span className="w-9 text-right font-mono text-[11px] font-semibold tabular-nums text-white">
                {zoomValue.toFixed(1)}x
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {onTogglePause && (
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-white/25 whitespace-nowrap shrink-0"
                >
                  {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  {paused ? 'Tiếp tục' : 'Tạm dừng'}
                </button>
              )}
              {torchSupported && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium backdrop-blur-sm transition whitespace-nowrap shrink-0 ${
                    torchOn ? 'bg-amber-400 text-slate-950' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {torchOn ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}
                  {torchOn ? 'Tắt đèn' : 'Đèn'}
                </button>
              )}
            </div>

            {onManualEntryClick && (
              <button
                type="button"
                onClick={onManualEntryClick}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-white/25 whitespace-nowrap shrink-0"
              >
                <Keyboard className="h-4 w-4" />
                Nhập tay
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
