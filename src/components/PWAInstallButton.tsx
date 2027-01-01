import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'full') {
      return (
        <p className="text-sm font-medium text-[#059669]">
          Ứng dụng đã được cài đặt trên thiết bị này.
        </p>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  if (variant === 'compact' && !isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === 'full'
            ? 'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98]'
            : 'flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59] whitespace-nowrap shrink-0'
        }
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{isIOS ? 'Cài lên iPhone' : 'Cài ứng dụng'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                {isIOS ? 'Cài đặt trên iPhone / iPad' : 'Thêm Quét Đơn vào màn hình chính'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {isIOS ? (
              <ol className="mt-4 space-y-3 text-sm text-slate-700">
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-[#0F766E]">01</span>
                  <span>
                    Mở bằng <strong>Safari</strong> và chạm nút <strong>Chia sẻ</strong>{' '}
                    <Share className="inline h-4 w-4 align-text-bottom text-[#0068FF]" /> ở thanh dưới cùng.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-[#0F766E]">02</span>
                  <span>
                    Cuộn xuống và chọn <strong>Thêm vào MH chính</strong> (Add to Home Screen).
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-[#0F766E]">03</span>
                  <span>Chạm <strong>Thêm</strong> để mở Quét Đơn toàn màn hình như ứng dụng thật.</span>
                </li>
              </ol>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Mở menu trình duyệt (biểu tượng 3 chấm) và chọn <strong>Cài đặt ứng dụng</strong> hoặc{' '}
                <strong>Thêm vào màn hình chính</strong> để dùng toàn màn hình và hỗ trợ offline.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 min-h-[44px] w-full rounded-xl bg-slate-100 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-200"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}
    </>
  );
}
