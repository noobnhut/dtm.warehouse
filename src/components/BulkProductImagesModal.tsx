import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderUp,
  ImagePlus,
  Loader2,
  RotateCcw,
  StopCircle,
  X,
} from 'lucide-react';
import { STORAGE_BUCKETS } from '../config/apiConfig.ts';
import { apiFetch } from '../utils/api.ts';
import {
  extractBasename,
  getFilenameStem,
  normalizeMatchKey,
  resolveImageMime,
  toSafeProductImageKey,
} from '../utils/productImageName.ts';

interface BulkProductImagesModalProps {
  open: boolean;
  onClose: () => void;
  onComplete: (summaryMessage: string) => void;
}

interface ProductMatchRow {
  id: number;
  product_code: string;
  seller_sku: string;
  image_file: string;
}

interface PreparedImage {
  file: File;
  safeName: string;
  originalName: string;
  size: number;
  matchedProductIds: number[];
  needsDbUpdateIds: number[];
}

interface UploadFailure {
  item: PreparedImage;
  reason: string;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const CONCURRENCY = 5;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildMatchLookup(products: ProductMatchRow[]) {
  const byImageFile = new Map<string, ProductMatchRow[]>();
  const byProductCode = new Map<string, ProductMatchRow[]>();
  const bySellerSku = new Map<string, ProductMatchRow[]>();

  const push = (map: Map<string, ProductMatchRow[]>, key: string, row: ProductMatchRow) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  };

  for (const row of products) {
    const rawImg = String(row.image_file ?? '').trim();
    if (rawImg && !/^https?:\/\//i.test(rawImg)) {
      const base = extractBasename(rawImg);
      if (base) {
        push(byImageFile, base.toLowerCase(), row);
        const safe = toSafeProductImageKey(base);
        if (safe) push(byImageFile, safe.toLowerCase(), row);
        const stemKey = normalizeMatchKey(getFilenameStem(base));
        if (stemKey) push(byImageFile, `stem:${stemKey}`, row);
      }
    }
    if (row.product_code) {
      push(byProductCode, normalizeMatchKey(row.product_code), row);
    }
    if (row.seller_sku) {
      push(bySellerSku, normalizeMatchKey(row.seller_sku), row);
    }
  }

  return (safeName: string, originalName: string): { matched: ProductMatchRow[]; needsUpdate: ProductMatchRow[] } => {
    const origBase = extractBasename(originalName);
    const stemKey = normalizeMatchKey(getFilenameStem(safeName));
    const origStemKey = normalizeMatchKey(getFilenameStem(origBase));

    const matchedMap = new Map<number, ProductMatchRow>();
    const addRows = (rows: ProductMatchRow[] | undefined) => {
      if (!rows) return;
      for (const r of rows) matchedMap.set(r.id, r);
    };

    // Priority 1: exact / case-insensitive image_file match
    addRows(byImageFile.get(safeName.toLowerCase()));
    if (origBase) addRows(byImageFile.get(origBase.toLowerCase()));
    // Priority 2: product_code / seller_sku match by filename stem
    if (matchedMap.size === 0) {
      addRows(byProductCode.get(stemKey));
      if (origStemKey && origStemKey !== stemKey) addRows(byProductCode.get(origStemKey));
    }
    if (matchedMap.size === 0) {
      addRows(bySellerSku.get(stemKey));
      if (origStemKey && origStemKey !== stemKey) addRows(bySellerSku.get(origStemKey));
    }
    // Priority 3: image_file stem match (different extension, e.g. .png vs .jpg)
    if (matchedMap.size === 0) {
      addRows(byImageFile.get(`stem:${stemKey}`));
      if (origStemKey && origStemKey !== stemKey) addRows(byImageFile.get(`stem:${origStemKey}`));
    }

    const matched = Array.from(matchedMap.values());
    const needsUpdate = matched.filter((r) => r.image_file !== safeName);
    return { matched, needsUpdate };
  };
}

export function BulkProductImagesModal({
  open,
  onClose,
  onComplete,
}: BulkProductImagesModalProps) {
  const [products, setProducts] = useState<ProductMatchRow[]>([]);
  const [loadingIndex, setLoadingIndex] = useState(false);
  const [indexError, setIndexError] = useState('');

  const [autoMatch, setAutoMatch] = useState(true);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [skippedInvalid, setSkippedInvalid] = useState(0);
  const [skippedTooLarge, setSkippedTooLarge] = useState(0);

  const [uploading, setUploading] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [linkedCount, setLinkedCount] = useState(0);
  const [totalToUpload, setTotalToUpload] = useState(0);
  const [failures, setFailures] = useState<UploadFailure[]>([]);
  const [unmatchedNames, setUnmatchedNames] = useState<string[]>([]);
  const [finished, setFinished] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [linkError, setLinkError] = useState('');

  const cancelRef = useRef(false);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedFiles([]);
    setSkippedInvalid(0);
    setSkippedTooLarge(0);
    setUploading(false);
    setDoneCount(0);
    setUploadedCount(0);
    setLinkedCount(0);
    setTotalToUpload(0);
    setFailures([]);
    setUnmatchedNames([]);
    setFinished(false);
    setCancelled(false);
    setLinkError('');
    setIndexError('');
    cancelRef.current = false;

    let active = true;
    setLoadingIndex(true);
    apiFetch('/api/products/image-match-index')
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          items?: ProductMatchRow[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Không tải được danh sách sản phẩm.');
        if (active) setProducts(data.items ?? []);
      })
      .catch((err: unknown) => {
        if (active) {
          setIndexError(err instanceof Error ? err.message : 'Không tải được danh sách sản phẩm.');
        }
      })
      .finally(() => {
        if (active) setLoadingIndex(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  const prepared = useMemo<PreparedImage[]>(() => {
    if (selectedFiles.length === 0) return [];
    const matcher = buildMatchLookup(products);
    const dedup = new Map<string, PreparedImage>();

    for (const file of selectedFiles) {
      const mime = resolveImageMime(file);
      const safeName = toSafeProductImageKey(file.name, mime);
      if (!safeName) continue;
      const { matched, needsUpdate } = autoMatch
        ? matcher(safeName, file.name)
        : { matched: [], needsUpdate: [] };

      dedup.set(safeName, {
        file,
        safeName,
        originalName: file.name,
        size: file.size,
        matchedProductIds: matched.map((m) => m.id),
        needsDbUpdateIds: needsUpdate.map((m) => m.id),
      });
    }
    return Array.from(dedup.values());
  }, [selectedFiles, products, autoMatch]);

  const stats = useMemo(() => {
    const totalBytes = prepared.reduce((sum, p) => sum + p.size, 0);
    const matchedImageCount = prepared.filter((p) => p.matchedProductIds.length > 0).length;
    const uniqueLinkProductIds = new Set<number>();
    for (const p of prepared) {
      for (const id of p.needsDbUpdateIds) uniqueLinkProductIds.add(id);
    }
    return {
      totalBytes,
      matchedImageCount,
      unmatchedImageCount: prepared.length - matchedImageCount,
      toUpdateProducts: uniqueLinkProductIds.size,
    };
  }, [prepared]);

  const handleFilesPicked = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid: File[] = [];
    let invalid = 0;
    let tooLarge = 0;

    for (const file of Array.from(fileList)) {
      const mime = resolveImageMime(file);
      const safeName = toSafeProductImageKey(file.name, mime);
      if (!mime || !safeName) {
        invalid += 1;
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        tooLarge += 1;
        continue;
      }
      valid.push(file);
    }

    setSelectedFiles(valid);
    setSkippedInvalid(invalid);
    setSkippedTooLarge(tooLarge);
    setFinished(false);
    setCancelled(false);
    setFailures([]);
    setUnmatchedNames([]);
    setLinkError('');
    setDoneCount(0);
    setUploadedCount(0);
    setLinkedCount(0);
  };

  const uploadSingleWithRetry = async (item: PreparedImage): Promise<string> => {
    let lastError = 'Lỗi không xác định.';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (cancelRef.current) throw new Error('Đã hủy.');
      try {
        const fd = new FormData();
        fd.append('filename', item.safeName);
        fd.append('image', item.file);

        const res = await apiFetch('/api/products/images/upload-one', {
          method: 'POST',
          body: fd,
        });
        const data = (await res.json().catch(() => ({}))) as { filename?: string; error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Lỗi tải lên (${res.status})`);
        }
        return data.filename || item.safeName;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Lỗi kết nối.';
        if (attempt === 0 && !cancelRef.current) {
          await new Promise((r) => window.setTimeout(r, 350));
        }
      }
    }
    throw new Error(lastError);
  };

  const runBatch = async (queue: PreparedImage[]) => {
    if (queue.length === 0) return;

    cancelRef.current = false;
    setUploading(true);
    setFinished(false);
    setCancelled(false);
    setLinkError('');
    setDoneCount(0);
    setUploadedCount(0);
    setLinkedCount(0);
    setTotalToUpload(queue.length);
    setFailures([]);
    setUnmatchedNames([]);

    const succeededLinks: Array<{ id: number; image_file: string }> = [];
    const failedList: UploadFailure[] = [];
    const unmatched: string[] = [];
    let okCount = 0;
    let finishedSoFar = 0;
    let cursor = 0;

    const worker = async () => {
      while (!cancelRef.current) {
        const idx = cursor;
        cursor += 1;
        if (idx >= queue.length) return;
        const item = queue[idx];
        try {
          const finalName = await uploadSingleWithRetry(item);
          okCount += 1;
          if (autoMatch) {
            if (item.matchedProductIds.length === 0) {
              unmatched.push(finalName);
            } else {
              for (const pid of item.needsDbUpdateIds) {
                succeededLinks.push({ id: pid, image_file: finalName });
              }
            }
          }
        } catch (err) {
          if (!cancelRef.current) {
            failedList.push({
              item,
              reason: err instanceof Error ? err.message : 'Lỗi không xác định.',
            });
          }
        } finally {
          finishedSoFar += 1;
          setDoneCount(finishedSoFar);
          setUploadedCount(okCount);
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker());
    await Promise.all(workers);

    let updatedRows = 0;
    if (autoMatch && succeededLinks.length > 0) {
      try {
        const linkRes = await apiFetch('/api/products/images/link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ links: succeededLinks }),
        });
        const linkData = (await linkRes.json().catch(() => ({}))) as {
          updatedCount?: number;
          error?: string;
        };
        if (!linkRes.ok) {
          setLinkError(linkData.error || 'Đã tải ảnh nhưng không cập nhật được liên kết sản phẩm.');
        } else {
          updatedRows = linkData.updatedCount ?? succeededLinks.length;
        }
      } catch {
        setLinkError('Đã tải ảnh nhưng lỗi kết nối khi cập nhật liên kết sản phẩm.');
      }
    }

    setLinkedCount(updatedRows);
    setFailures(failedList);
    setUnmatchedNames(unmatched);
    setCancelled(cancelRef.current);
    setFinished(true);
    setUploading(false);

    if (okCount > 0) {
      const msg =
        updatedRows > 0
          ? `Đã tải ${okCount} ảnh lên Supabase Storage và cập nhật ${updatedRows} sản phẩm.`
          : `Đã tải ${okCount} ảnh lên Supabase Storage.`;
      onComplete(msg);
    }
  };

  if (!open) return null;

  const progressPct = totalToUpload > 0 ? Math.min(100, Math.round((doneCount / totalToUpload) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E]">
              <FolderUp className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Tải ảnh sản phẩm hàng loạt</h3>
              <p className="text-xs text-slate-500">
                Đích lưu trữ:{' '}
                <span className="font-mono font-semibold text-slate-700">
                  Supabase Storage / {STORAGE_BUCKETS.productImages}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Hidden inputs */}
          <input
            ref={filesInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => {
              handleFilesPicked(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              handleFilesPicked(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Selection controls */}
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center space-y-3">
            <p className="text-xs text-slate-600">
              Chọn cả thư mục ảnh hoặc chọn nhiều file ảnh (PNG, JPG, WEBP · tối đa 5 MB/ảnh).
              Hệ thống tự tải song song 5 ảnh/lượt để tải nhanh hàng trăm ảnh.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-60"
              >
                <FolderUp className="h-4 w-4" />
                Chọn cả thư mục ảnh
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <ImagePlus className="h-4 w-4" />
                Chọn nhiều file ảnh
              </button>
            </div>
          </div>

          {/* Auto-match option */}
          <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 px-3.5 py-3 ring-1 ring-slate-200/70 cursor-pointer">
            <input
              type="checkbox"
              checked={autoMatch}
              disabled={uploading}
              onChange={(e) => setAutoMatch(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
            />
            <span className="text-xs text-slate-700 leading-relaxed">
              <strong className="font-semibold text-slate-900">
                Tự khớp &amp; cập nhật sản phẩm
              </strong>{' '}
              — Tự động đối chiếu tên file ảnh với cột <span className="font-mono">Tên file ảnh</span>,{' '}
              <span className="font-mono">Mã sản phẩm</span> hoặc{' '}
              <span className="font-mono">Seller SKU</span> (đã nạp{' '}
              <span className="font-mono font-semibold text-[#0F766E]">
                {loadingIndex ? '...' : products.length}
              </span>{' '}
              sản phẩm).
            </span>
          </label>

          {indexError && (
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 ring-1 ring-amber-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{indexError} (Vẫn có thể tải ảnh lên bucket theo tên file.)</span>
            </div>
          )}

          {/* Selected preview stats */}
          {prepared.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                <div className="text-[11px] font-medium text-slate-500">Ảnh hợp lệ</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {prepared.length} ảnh
                </div>
                <div className="text-[11px] text-slate-500">{formatBytes(stats.totalBytes)}</div>
              </div>

              {autoMatch ? (
                <>
                  <div className="rounded-xl bg-teal-50/70 px-3.5 py-2.5 ring-1 ring-teal-200/70">
                    <div className="text-[11px] font-medium text-[#0F766E]">Khớp sản phẩm</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-[#0F766E] tabular-nums">
                      {stats.matchedImageCount} / {prepared.length} ảnh
                    </div>
                    <div className="text-[11px] text-teal-800/80">
                      Cần cập nhật {stats.toUpdateProducts} SP
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                    <div className="text-[11px] font-medium text-slate-500">Chưa khớp mã</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-700 tabular-nums">
                      {stats.unmatchedImageCount} ảnh
                    </div>
                    <div className="text-[11px] text-slate-500">Vẫn tải lên bucket</div>
                  </div>
                </>
              ) : (
                <div className="sm:col-span-2 rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70 flex items-center text-xs text-slate-600">
                  Sẽ tải toàn bộ ảnh lên đúng tên file gốc (tự chuẩn hóa ký tự tiếng Việt nếu có).
                </div>
              )}
            </div>
          )}

          {(skippedInvalid > 0 || skippedTooLarge > 0) && (
            <p className="text-[11px] text-amber-700">
              Đã bỏ qua:{' '}
              {skippedInvalid > 0 && `${skippedInvalid} file không phải ảnh`}
              {skippedInvalid > 0 && skippedTooLarge > 0 && ' · '}
              {skippedTooLarge > 0 && `${skippedTooLarge} ảnh vượt 5 MB`}.
            </p>
          )}

          {/* Upload Progress */}
          {(uploading || finished) && totalToUpload > 0 && (
            <div className="space-y-2 rounded-xl bg-slate-50 p-3.5 ring-1 ring-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5 text-slate-800">
                  {uploading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F766E]" />
                      Đang tải ảnh lên...
                    </>
                  ) : cancelled ? (
                    <>
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                      Đã dừng tải lên
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#0F766E]" />
                      Hoàn tất tải lên
                    </>
                  )}
                </span>
                <span className="font-mono tabular-nums text-slate-700">
                  {doneCount} / {totalToUpload} ({progressPct}%)
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-[#0F766E] transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                <span>
                  Thành công:{' '}
                  <strong className="font-mono text-[#0F766E]">{uploadedCount}</strong>
                </span>
                {autoMatch && (
                  <span>
                    Đã cập nhật SP:{' '}
                    <strong className="font-mono text-[#0F766E]">{linkedCount}</strong>
                  </span>
                )}
                <span>
                  Lỗi: <strong className="font-mono text-red-600">{failures.length}</strong>
                </span>
              </div>
            </div>
          )}

          {linkError && (
            <div className="rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-700 ring-1 ring-red-200">
              {linkError}
            </div>
          )}

          {/* Failures list */}
          {failures.length > 0 && !uploading && (
            <div className="space-y-2 rounded-xl bg-red-50/70 p-3 ring-1 ring-red-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-red-800">
                  {failures.length} ảnh bị lỗi tải lên
                </span>
                <button
                  type="button"
                  onClick={() => void runBatch(failures.map((f) => f.item))}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  Thử lại ảnh lỗi
                </button>
              </div>
              <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-red-700">
                {failures.slice(0, 50).map((f) => (
                  <li key={f.item.safeName} className="truncate font-mono">
                    {f.item.originalName}: {f.reason}
                  </li>
                ))}
                {failures.length > 50 && <li>...và {failures.length - 50} ảnh khác</li>}
              </ul>
            </div>
          )}

          {/* Unmatched list */}
          {finished && autoMatch && unmatchedNames.length > 0 && (
            <div className="space-y-1.5 rounded-xl bg-amber-50/60 p-3 ring-1 ring-amber-200/80">
              <div className="text-xs font-semibold text-amber-800">
                {unmatchedNames.length} ảnh chưa khớp mã SP (vẫn đã lưu trong bucket)
              </div>
              <p className="max-h-20 overflow-y-auto font-mono text-[11px] text-amber-900/80 leading-relaxed">
                {unmatchedNames.slice(0, 80).join(', ')}
                {unmatchedNames.length > 80 ? `, ... (+${unmatchedNames.length - 80})` : ''}
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 px-5 py-3.5">
          {uploading ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              <StopCircle className="h-4 w-4" />
              Dừng tải lên
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {finished ? 'Đóng' : 'Hủy'}
              </button>
              <button
                type="button"
                disabled={prepared.length === 0}
                onClick={() => void runBatch(prepared)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-5 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-50"
              >
                <FolderUp className="h-4 w-4" />
                {prepared.length > 0 ? `Bắt đầu tải ${prepared.length} ảnh` : 'Bắt đầu tải lên'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
