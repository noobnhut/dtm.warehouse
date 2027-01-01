import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadPackingExcelTemplate,
  importPackingExcel,
  type PackingExcelImportResult,
} from '../utils/sync.ts';

interface PackingExcelModalProps {
  open: boolean;
  isManager: boolean;
  isOnline: boolean;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onImported: () => void;
}

export function PackingExcelModal({
  open,
  isManager,
  isOnline,
  onClose,
  onNotify,
  onImported,
}: PackingExcelModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [result, setResult] = useState<PackingExcelImportResult | null>(null);

  if (!open) return null;

  const resetAndClose = () => {
    if (uploading) return;
    setSelectedFile(null);
    setResult(null);
    setDragging(false);
    onClose();
  };

  const handlePickFile = (file: File | null | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      onNotify('Vui lòng chọn file Excel có đuôi .xlsx hoặc .xls.', 'warning');
      return;
    }
    setSelectedFile(file);
    setResult(null);
  };

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    const res = await downloadPackingExcelTemplate();
    setDownloadingTemplate(false);
    if (res.ok) {
      onNotify('Đã tải file mẫu Excel.', 'success');
    } else {
      onNotify(res.error || 'Không thể tải file mẫu.', 'error');
    }
  };

  const handleImport = async () => {
    if (!selectedFile || uploading) return;
    setUploading(true);
    setResult(null);
    const res = await importPackingExcel(selectedFile);
    setUploading(false);
    setResult(res);

    if (!res.ok) {
      onNotify(res.error || 'Không thể nhập file Excel.', 'error');
      return;
    }

    const imported = res.importedCount ?? 0;
    const skippedDup = res.skippedDuplicates ?? 0;
    if (imported > 0) {
      onImported();
      onNotify(
        `Đã nhập ${imported} đơn đóng gói${skippedDup > 0 ? ` (bỏ qua ${skippedDup} mã trùng)` : ''}.`,
        'success'
      );
    } else {
      onNotify('Không có đơn mới nào được thêm từ file Excel.', 'warning');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="packing-excel-modal-title"
      onClick={resetAndClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#059669] ring-1 ring-emerald-200/80">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h3 id="packing-excel-modal-title" className="text-base font-bold text-slate-900">
                Nhập file Excel đơn đóng gói
              </h3>
              <p className="text-xs text-slate-500">Hỗ trợ định dạng .xlsx và .xls (tối đa 10.000 dòng)</p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            disabled={uploading}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Column instructions + sample template */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs text-slate-700 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-900">Cột hỗ trợ trong file Excel</p>
            <button
              type="button"
              disabled={!isOnline || downloadingTemplate}
              onClick={handleDownloadTemplate}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 text-[11px] font-semibold text-[#0F766E] hover:bg-emerald-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingTemplate ? 'Đang tải...' : 'Tải file mẫu'}
            </button>
          </div>
          <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-600">
            <li>
              <strong className="text-slate-800">Mã đơn</strong> (bắt buộc) — tự bỏ qua nếu mã đã tồn tại hoặc trùng trong file.
            </li>
            <li>
              <strong className="text-slate-800">Người gói</strong> (tùy chọn) —{' '}
              {isManager
                ? 'quản lý có thể giữ tên người gói từ file hoặc bỏ trống.'
                : 'nhân viên sẽ được tự động gán theo tài khoản đang đăng nhập.'}
            </li>
            <li>
              <strong className="text-slate-800">Thời gian đóng gói</strong> (tùy chọn) — hỗ trợ <span className="font-mono">dd/MM/yyyy HH:mm</span> hoặc định dạng ngày Excel; bỏ trống sẽ lấy giờ hiện tại.
            </li>
            <li>
              <strong className="text-slate-800">Ghi chú</strong> (tùy chọn, tối đa 500 ký tự). Các dòng có trạng thái <em>Đã hủy</em> sẽ tự động bỏ qua.
            </li>
          </ul>
        </div>

        {/* File dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragging) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handlePickFile(e.dataTransfer.files?.[0]);
          }}
          onClick={() => !uploading && inputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition ${
            dragging
              ? 'border-[#0F766E] bg-teal-50/60'
              : selectedFile
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-slate-300 bg-white hover:border-[#0F766E] hover:bg-slate-50/60'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              handlePickFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Upload className={`h-7 w-7 ${selectedFile ? 'text-[#059669]' : 'text-slate-400'}`} />
          {selectedFile ? (
            <div className="mt-2">
              <p className="text-sm font-semibold text-slate-900 break-all">{selectedFile.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {(selectedFile.size / 1024).toFixed(1)} KB · Nhấn để đổi file khác
              </p>
            </div>
          ) : (
            <div className="mt-2">
              <p className="text-sm font-semibold text-slate-800">Chọn hoặc kéo thả file Excel vào đây</p>
              <p className="mt-0.5 text-xs text-slate-500">Hỗ trợ .xlsx, .xls (tối đa 15 MB)</p>
            </div>
          )}
        </div>

        {/* Result summary */}
        {result && (
          <div
            className={`rounded-xl p-3.5 text-xs ring-1 ${
              result.ok && (result.importedCount ?? 0) > 0
                ? 'bg-emerald-50 text-emerald-950 ring-emerald-200'
                : result.ok
                  ? 'bg-amber-50 text-amber-950 ring-amber-200'
                  : 'bg-red-50 text-red-950 ring-red-200'
            }`}
          >
            {result.ok ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  {(result.importedCount ?? 0) > 0 ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
                  )}
                  <span>Kết quả nhập dữ liệu ({result.totalRowsInFile ?? 0} dòng trong file)</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                    Đã nhập thành công: <strong className="font-mono text-emerald-700">{result.importedCount ?? 0}</strong>
                  </div>
                  <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                    Trùng mã (bỏ qua): <strong className="font-mono text-amber-700">{result.skippedDuplicates ?? 0}</strong>
                  </div>
                  <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                    Lỗi / thiếu mã: <strong className="font-mono text-red-700">{result.skippedInvalid ?? 0}</strong>
                  </div>
                  {(result.skippedCancelled ?? 0) > 0 && (
                    <div className="rounded-lg bg-white/80 px-2.5 py-1.5">
                      Đã hủy (bỏ qua): <strong className="font-mono text-slate-700">{result.skippedCancelled}</strong>
                    </div>
                  )}
                </div>
                {result.errors && result.errors.length > 0 && (
                  <div className="max-h-32 overflow-y-auto rounded-lg bg-white/80 px-2.5 py-2 text-[11px] text-slate-700 space-y-0.5">
                    {result.errors.map((errLine, idx) => (
                      <p key={idx}>{errLine}</p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2 font-medium">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{result.error || 'Không thể nhập file Excel.'}</span>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={uploading}
            onClick={resetAndClose}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {result?.ok ? 'Đóng' : 'Hủy'}
          </button>
          <button
            type="button"
            disabled={!isOnline || !selectedFile || uploading}
            onClick={handleImport}
            className="flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            <Upload className="h-4 w-4" />
            {uploading ? 'Đang nhập...' : 'Bắt đầu nhập'}
          </button>
        </div>
      </div>
    </div>
  );
}
