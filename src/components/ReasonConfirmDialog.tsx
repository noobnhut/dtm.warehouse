import { useEffect, useState } from 'react';

interface ReasonConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  requiredReason?: boolean;
  destructive?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}

export function ReasonConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  reasonLabel = 'Lý do',
  reasonPlaceholder = 'Nhập lý do thực hiện để lưu lịch sử...',
  requiredReason = false,
  destructive = false,
  onConfirm,
  onCancel,
}: ReasonConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setError('');
      setSubmitting(false);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = reason.trim();
    if (requiredReason && clean.length < 2) {
      setError('Vui lòng nhập lý do (tối thiểu 2 ký tự).');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onConfirm(clean);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reason-dialog-title"
      onClick={onCancel}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
      >
        <h3 id="reason-dialog-title" className="text-base font-bold text-slate-900">
          {title}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{message}</p>

        <div className="mt-4">
          <label className="block text-xs font-semibold text-slate-700">
            {reasonLabel}{' '}
            {requiredReason ? (
              <span className="text-red-600">*</span>
            ) : (
              <span className="font-normal text-slate-400">(tùy chọn)</span>
            )}
          </label>
          <textarea
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError('');
            }}
            rows={2}
            maxLength={300}
            autoFocus
            placeholder={reasonPlaceholder}
            className="mt-1.5 w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
          />
          {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className={`min-h-[44px] rounded-xl px-4 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-60 ${
              destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-[#0F766E] hover:bg-[#0D5F59]'
            }`}
          >
            {submitting ? 'Đang xử lý...' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
