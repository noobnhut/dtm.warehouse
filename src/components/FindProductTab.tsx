import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Boxes,
  Camera,
  Copy,
  FileSpreadsheet,
  ImageOff,
  MapPin,
  Package,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import type { ProductFilters, ProductItem } from '../types/models.ts';
import { apiFetch } from '../utils/api.ts';
import {
  copyToClipboard,
  formatScanFormatLabel,
  playScanBeep,
} from '../utils/feedback.ts';
import { useHardwareScanner } from '../utils/useHardwareScanner.ts';
import { BarcodeScannerBox } from './BarcodeScannerBox.tsx';

interface FindProductTabProps {
  isManager: boolean;
  onOpenManageProducts?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function splitLocations(raw: string): string[] {
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function FindProductTab({
  isManager,
  onOpenManageProducts,
  onNotify,
}: FindProductTabProps) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedSize, setSelectedSize] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(true);

  const [filters, setFilters] = useState<ProductFilters>({
    categories: [],
    colors: [],
    sizes: [],
    totalProducts: 0,
  });
  const [filtersLoaded, setFiltersLoaded] = useState(false);
  const [items, setItems] = useState<ProductItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [failedImages, setFailedImages] = useState<Set<number>>(new Set());
  const [zoomItem, setZoomItem] = useState<ProductItem | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);

  useHardwareScanner({
    enabled: !scannerOpen && !zoomItem,
    onScan: (code) => {
      setQuery(code);
      playScanBeep(true);
      onNotify(`Quét máy quét thành công · Đang tìm: ${code}`, 'success');
    },
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Debounce text input cleanly
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => window.clearTimeout(id);
  }, [query]);

  const hasSearchCriteria = Boolean(
    debouncedQuery || selectedCategory || selectedColor || selectedSize
  );

  const loadFilters = useCallback(async () => {
    try {
      const res = await apiFetch('/api/products/filters');
      if (!res.ok) return;
      const data = (await res.json()) as ProductFilters;
      setFilters(data);
    } catch {
      // Keep previous filters when offline
    } finally {
      setFiltersLoaded(true);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    if (!debouncedQuery && !selectedCategory && !selectedColor && !selectedSize) {
      setItems([]);
      setTotalMatched(0);
      setErrorMsg('');
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (selectedCategory) params.set('category', selectedCategory);
      if (selectedColor) params.set('color', selectedColor);
      if (selectedSize) params.set('size', selectedSize);

      const url = `/api/products?${params.toString()}`;
      const res = await apiFetch(url);
      if (!res.ok) {
        throw new Error('Không thể tải danh sách sản phẩm.');
      }
      const data = (await res.json()) as { items: ProductItem[]; total?: number };
      setItems(data.items ?? []);
      setTotalMatched(typeof data.total === 'number' ? data.total : (data.items?.length ?? 0));
      setFailedImages(new Set());
    } catch {
      setErrorMsg('Không kết nối được máy chủ để tìm hàng.');
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, selectedCategory, selectedColor, selectedSize]);

  useEffect(() => {
    void loadFilters();
  }, [loadFilters]);

  useEffect(() => {
    if (!hasSearchCriteria) {
      setItems([]);
      setTotalMatched(0);
      setErrorMsg('');
      setLoading(false);
      return;
    }
    void loadProducts();
  }, [hasSearchCriteria, loadProducts]);

  const activeFilterCount =
    (selectedCategory ? 1 : 0) + (selectedColor ? 1 : 0) + (selectedSize ? 1 : 0);

  const handleClearFilters = () => {
    setSelectedCategory('');
    setSelectedColor('');
    setSelectedSize('');
    setQuery('');
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      onNotify('Vui lòng chọn file Excel định dạng .xlsx hoặc .xls.');
      return;
    }

    setUploading(true);
    try {
      const buffer = await file.arrayBuffer();
      const res = await apiFetch('/api/products/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
        },
        body: buffer,
      });
      const data = (await res.json()) as { ok?: boolean; importedCount?: number; error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Lỗi nạp file Excel.');
        return;
      }
      onNotify(`Đã nạp ${data.importedCount ?? 0} dòng sản phẩm.`);
      setSelectedCategory('');
      setSelectedColor('');
      setSelectedSize('');
      setQuery('');
      setDebouncedQuery('');
      setItems([]);
      setTotalMatched(0);
      await loadFilters();
    } catch {
      onNotify('Không thể tải file Excel lên máy chủ.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden Excel upload input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        className="hidden"
        onChange={(e) => void handleExcelFileChange(e)}
      />

      {/* Search & action bar */}
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm mã SP, Seller SKU, tên hàng hoặc vị trí kệ..."
              className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Xóa từ khóa"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-sm font-semibold text-white transition hover:bg-slate-800 whitespace-nowrap"
            title="Quét mã vạch để tìm nhanh"
            aria-label="Quét mã vạch tìm hàng"
          >
            <Camera className="h-4 w-4" />
            <span className="hidden sm:inline">Quét mã</span>
          </button>

          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className={`flex min-h-[46px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
              activeFilterCount > 0 || filtersOpen
                ? 'bg-teal-50 text-[#0F766E]'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Bộ lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>

          {isManager && (
            <>
              {onOpenManageProducts && (
                <button
                  type="button"
                  onClick={onOpenManageProducts}
                  className="flex min-h-[46px] items-center gap-1.5 rounded-xl bg-amber-50 px-3.5 text-xs font-semibold text-[#B45309] transition hover:bg-amber-100 whitespace-nowrap"
                >
                  <Boxes className="h-4 w-4" />
                  Quản lý SP
                </button>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[46px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                <Upload className="h-4 w-4" />
                {uploading ? 'Đang nạp...' : 'Nạp Excel'}
              </button>
            </>
          )}
        </div>

        {/* Summary line */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {!filtersLoaded ? (
              'Đang kiểm tra kho sản phẩm...'
            ) : filters.totalProducts > 0 ? (
              hasSearchCriteria ? (
                <>
                  Đang hiển thị{' '}
                  <strong className="font-mono tabular-nums text-slate-900">{items.length}</strong>
                  {totalMatched > items.length ? ` / ${totalMatched}` : ''} kết quả · Tổng kho{' '}
                  <strong className="font-mono tabular-nums text-[#0F766E]">
                    {filters.totalProducts}
                  </strong>{' '}
                  mã hàng
                </>
              ) : (
                <>
                  Tổng kho{' '}
                  <strong className="font-mono tabular-nums text-[#0F766E]">
                    {filters.totalProducts}
                  </strong>{' '}
                  mã hàng · Nhập từ khóa, quét mã hoặc chọn bộ lọc để tìm.
                </>
              )
            ) : (
              'Chưa có dữ liệu sản phẩm.'
            )}
          </span>
          {(activeFilterCount > 0 || query) && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="font-semibold text-[#0F766E] hover:underline"
            >
              Xóa tìm kiếm &amp; lọc
            </button>
          )}
        </div>

        {/* Filter Chips */}
        {filtersOpen && filters.totalProducts > 0 && (
          <div className="space-y-3 border-t border-slate-100 pt-3">
            {filters.categories.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Loại sản phẩm</p>
                <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                  {filters.categories.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(active ? '' : cat)}
                        className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-semibold transition whitespace-nowrap ${
                          active
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {filters.colors.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Màu sắc</p>
                <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                  {filters.colors.map((c) => {
                    const active = selectedColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSelectedColor(active ? '' : c)}
                        className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-semibold transition whitespace-nowrap ${
                          active
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {filters.sizes.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Size</p>
                <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                  {filters.sizes.map((s) => {
                    const active = selectedSize === s;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSelectedSize(active ? '' : s)}
                        className={`min-h-[36px] min-w-[44px] shrink-0 rounded-xl px-3 text-xs font-semibold transition whitespace-nowrap ${
                          active
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* States */}
      {errorMsg && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white py-14 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">
          Đang tra cứu sản phẩm...
        </div>
      ) : !filtersLoaded ? (
        <div className="rounded-2xl bg-white py-14 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">
          Đang chuẩn bị chức năng tìm hàng...
        </div>
      ) : filters.totalProducts === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-14 text-center shadow-sm ring-1 ring-slate-200/70">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-[#0F766E]">
            <FileSpreadsheet className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-slate-900">
            Chưa nạp dữ liệu Excel sản phẩm
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
            Chọn file <span className="font-mono text-slate-800">excel_file_data.xlsx</span> (9 cột: Mã sản phẩm, Tên sản phẩm, Loại sản phẩm, Màu, Size, Seller SKU, Tồn đầu, Vị trí, Tên file ảnh) để bắt đầu tra cứu.
          </p>
          {isManager ? (
            <div className="mt-5 flex flex-col items-center gap-3">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#0F766E] px-6 text-sm font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98] disabled:opacity-60"
              >
                <Upload className="h-4 w-4" />
                {uploading ? 'Đang nạp dữ liệu...' : 'Chọn file excel_file_data.xlsx'}
              </button>
            </div>
          ) : (
            <p className="mt-4 text-xs font-medium text-slate-500">
              Vui lòng liên hệ Quản lý để nạp hoặc cập nhật dữ liệu Excel sản phẩm.
            </p>
          )}
        </div>
      ) : !hasSearchCriteria ? (
        <div className="rounded-2xl bg-white px-6 py-14 text-center shadow-sm ring-1 ring-slate-200/70">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-[#0F766E]">
            <Search className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-slate-900">
            Nhập từ khóa hoặc quét mã để tìm hàng
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
            Danh sách sản phẩm chỉ hiển thị khi bạn tìm kiếm theo mã SP, Seller SKU, tên hàng, vị trí kệ hoặc chọn bộ lọc loại / màu / size.
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-14 text-center shadow-sm ring-1 ring-slate-200/70">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
            <Package className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            Không tìm thấy sản phẩm phù hợp
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Thử đổi từ khóa tìm kiếm hoặc bỏ bớt bộ lọc loại / màu / size.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const locations = splitLocations(item.location);
            const showImage = Boolean(item.imageUrl) && !failedImages.has(item.id);
            return (
              <div
                key={item.id}
                className="flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70"
              >
                <div className="flex gap-3.5 p-4">
                  {/* Product image thumbnail */}
                  <button
                    type="button"
                    disabled={!showImage}
                    onClick={() => showImage && setZoomItem(item)}
                    className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 text-slate-400 disabled:cursor-default"
                    title={showImage ? 'Xem ảnh lớn' : 'Chưa có ảnh'}
                  >
                    {showImage ? (
                      <img
                        src={item.imageUrl!}
                        alt={`${item.product_code} ${item.name}`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedImages((prev) => {
                            const next = new Set(prev);
                            next.add(item.id);
                            return next;
                          })
                        }
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 px-1 text-center">
                        <ImageOff className="h-6 w-6 text-slate-300" />
                        <span className="text-[10px] text-slate-400">Thiếu ảnh</span>
                      </div>
                    )}
                  </button>

                  {/* Product core details */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-mono text-sm font-bold text-[#0F766E]">
                        {item.product_code || '—'}
                      </p>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-slate-700">
                        Tồn: {item.opening_stock}
                      </span>
                    </div>
                    <h3 className="mt-0.5 line-clamp-2 text-sm font-semibold leading-snug text-slate-900">
                      {item.name || 'Chưa có tên sản phẩm'}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      {[item.category, item.color, item.size ? `Size ${item.size}` : '']
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </p>
                  </div>
                </div>

                {/* Location badges + Seller SKU row */}
                <div className="mt-auto space-y-2.5 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                    {locations.length > 0 ? (
                      locations.map((loc) => (
                        <span
                          key={loc}
                          className="rounded-lg bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold text-[#B45309] ring-1 ring-amber-200/80"
                        >
                          {loc}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">Chưa gán vị trí kệ</span>
                    )}
                  </div>

                  {item.seller_sku && (
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate font-mono text-xs text-slate-600">
                        SKU: <span className="font-semibold text-slate-800">{item.seller_sku}</span>
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          await copyToClipboard(item.seller_sku);
                          onNotify(`Đã sao chép SKU: ${item.seller_sku}`);
                        }}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-900"
                        aria-label={`Sao chép SKU ${item.seller_sku}`}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Image zoom modal */}
      {zoomItem && zoomItem.imageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomItem(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <p className="font-mono text-sm font-bold text-[#0F766E]">{zoomItem.product_code}</p>
                <p className="truncate text-xs text-slate-600">
                  {zoomItem.name} · {zoomItem.color} {zoomItem.size ? `· Size ${zoomItem.size}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomItem(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="bg-slate-950">
              <img
                src={zoomItem.imageUrl}
                alt={`${zoomItem.product_code} ${zoomItem.name}`}
                referrerPolicy="no-referrer"
                className="mx-auto max-h-[65dvh] w-full object-contain"
              />
            </div>
            {zoomItem.location && (
              <div className="flex flex-wrap items-center gap-1.5 px-4 py-3">
                <span className="text-xs font-medium text-slate-500">Vị trí:</span>
                {splitLocations(zoomItem.location).map((loc) => (
                  <span
                    key={loc}
                    className="rounded-lg bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold text-[#B45309] ring-1 ring-amber-200/80"
                  >
                    {loc}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Barcode scanner modal for fast product lookup */}
      {scannerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Quét mã tìm sản phẩm</h3>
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
              elementId="qr-reader-find"
              active={scannerOpen}
              compact
              onScanSuccess={(code, format) => {
                setScannerOpen(false);
                setQuery(code);
                playScanBeep(true);
                onNotify(`Quét ${formatScanFormatLabel(format)} thành công · Đang tìm: ${code}`, 'success');
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
