import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Boxes,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  ImagePlus,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { STORAGE_BUCKETS } from '../config/apiConfig.ts';
import type { ProductFilters, ProductItem } from '../types/models.ts';
import { apiFetch } from '../utils/api.ts';
import { BulkProductImagesModal } from './BulkProductImagesModal.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface ManageProductsTabProps {
  onNotify: (msg: string) => void;
}

interface ProductFormState {
  product_code: string;
  name: string;
  category: string;
  color: string;
  size: string;
  seller_sku: string;
  opening_stock: string;
  location: string;
  image_file: string;
}

const EMPTY_FORM: ProductFormState = {
  product_code: '',
  name: '',
  category: '',
  color: '',
  size: '',
  seller_sku: '',
  opening_stock: '0',
  location: '',
  image_file: '',
};

const PAGE_SIZE = 50;

function splitLocations(raw: string): string[] {
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ManageProductsTab({ onNotify }: ManageProductsTabProps) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedSize, setSelectedSize] = useState('');
  const [page, setPage] = useState(0);

  const [filters, setFilters] = useState<ProductFilters>({
    categories: [],
    colors: [],
    sizes: [],
    totalProducts: 0,
  });
  const [items, setItems] = useState<ProductItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [failedImages, setFailedImages] = useState<Set<number>>(new Set());
  const [uploadingExcel, setUploadingExcel] = useState(false);

  // Modal state for Create / Edit
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ProductItem | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingImageFile, setPendingImageFile] = useState<File | null>(null);
  const [pendingImagePreview, setPendingImagePreview] = useState<string | null>(null);

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<ProductItem | null>(null);

  // Bulk image upload modal
  const [bulkImagesOpen, setBulkImagesOpen] = useState(false);

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(0);
    }, 200);
    return () => window.clearTimeout(id);
  }, [query]);

  useEffect(() => {
    return () => {
      if (pendingImagePreview) {
        URL.revokeObjectURL(pendingImagePreview);
      }
    };
  }, [pendingImagePreview]);

  const loadFilters = useCallback(async () => {
    try {
      const res = await apiFetch('/api/products/filters');
      if (!res.ok) return;
      const data = (await res.json()) as ProductFilters;
      setFilters(data);
    } catch {
      // Keep previous filters
    }
  }, []);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (selectedCategory) params.set('category', selectedCategory);
      if (selectedColor) params.set('color', selectedColor);
      if (selectedSize) params.set('size', selectedSize);
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));

      const res = await apiFetch(`/api/products?${params.toString()}`);
      if (!res.ok) {
        throw new Error('Không thể tải danh sách sản phẩm.');
      }
      const data = (await res.json()) as { items: ProductItem[]; total?: number };
      setItems(data.items ?? []);
      setTotalMatched(typeof data.total === 'number' ? data.total : (data.items?.length ?? 0));
      setFailedImages(new Set());
    } catch {
      setErrorMsg('Không kết nối được máy chủ để tải danh sách sản phẩm.');
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, selectedCategory, selectedColor, selectedSize, page]);

  useEffect(() => {
    void loadFilters();
  }, [loadFilters]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const openCreateModal = () => {
    setEditingItem(null);
    setForm(EMPTY_FORM);
    setFormError('');
    if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
    setPendingImageFile(null);
    setPendingImagePreview(null);
    setFormOpen(true);
  };

  const openEditModal = (item: ProductItem) => {
    setEditingItem(item);
    setForm({
      product_code: item.product_code,
      name: item.name,
      category: item.category,
      color: item.color,
      size: item.size,
      seller_sku: item.seller_sku,
      opening_stock: String(item.opening_stock ?? 0),
      location: item.location,
      image_file: item.image_file,
    });
    setFormError('');
    if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
    setPendingImageFile(null);
    setPendingImagePreview(null);
    setFormOpen(true);
  };

  const closeFormModal = () => {
    if (saving) return;
    setFormOpen(false);
    if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
    setPendingImageFile(null);
    setPendingImagePreview(null);
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setFormError('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Ảnh sản phẩm tối đa 5 MB.');
      return;
    }
    setFormError('');
    if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
    setPendingImageFile(file);
    setPendingImagePreview(URL.createObjectURL(file));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!form.product_code.trim() && !form.name.trim() && !form.seller_sku.trim()) {
      setFormError('Vui lòng nhập ít nhất Mã sản phẩm, Tên sản phẩm hoặc Seller SKU.');
      return;
    }

    const stockNum = form.opening_stock.trim() === '' ? 0 : Number(form.opening_stock);
    if (!Number.isFinite(stockNum)) {
      setFormError('Tồn đầu phải là số hợp lệ.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        product_code: form.product_code.trim(),
        name: form.name.trim(),
        category: form.category.trim(),
        color: form.color.trim(),
        size: form.size.trim(),
        seller_sku: form.seller_sku.trim(),
        opening_stock: Math.trunc(stockNum),
        location: form.location.trim(),
        image_file: form.image_file.trim(),
      };

      const url = editingItem ? `/api/products/${editingItem.id}` : '/api/products';
      const method = editingItem ? 'PUT' : 'POST';

      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as ProductItem & { error?: string };
      if (!res.ok) {
        setFormError(data.error || 'Không thể lưu sản phẩm.');
        return;
      }

      // If a new image file was selected, upload it right after saving the record
      if (pendingImageFile && data.id) {
        const fd = new FormData();
        fd.append('image', pendingImageFile);
        const imgRes = await apiFetch(`/api/products/${data.id}/image`, {
          method: 'POST',
          body: fd,
        });
        if (!imgRes.ok) {
          const imgErr = (await imgRes.json().catch(() => ({}))) as { error?: string };
          onNotify(
            `Đã lưu sản phẩm nhưng tải ảnh thất bại: ${imgErr.error || 'Lỗi không xác định'}.`
          );
          setFormOpen(false);
          if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
          setPendingImageFile(null);
          setPendingImagePreview(null);
          await Promise.all([loadFilters(), loadProducts()]);
          return;
        }
      }

      onNotify(
        editingItem
          ? `Đã cập nhật sản phẩm ${data.product_code || data.name}.`
          : `Đã thêm sản phẩm ${data.product_code || data.name}.`
      );
      setFormOpen(false);
      if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
      setPendingImageFile(null);
      setPendingImagePreview(null);
      await Promise.all([loadFilters(), loadProducts()]);
    } catch {
      setFormError('Không kết nối được máy chủ để lưu sản phẩm.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    try {
      const res = await apiFetch(`/api/products/${target.id}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Không thể xóa sản phẩm.');
        return;
      }
      onNotify(`Đã xóa sản phẩm ${target.product_code || target.name}.`);
      if (items.length === 1 && page > 0) {
        setPage((p) => p - 1);
      }
      await Promise.all([loadFilters(), loadProducts()]);
    } catch {
      onNotify('Không kết nối được máy chủ để xóa sản phẩm.');
    }
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      onNotify('Vui lòng chọn file Excel định dạng .xlsx hoặc .xls.');
      return;
    }

    setUploadingExcel(true);
    try {
      const buffer = await file.arrayBuffer();
      const res = await apiFetch('/api/products/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buffer,
      });
      const data = (await res.json().catch(() => ({}))) as { importedCount?: number; error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Lỗi nạp file Excel.');
        return;
      }
      onNotify(`Đã nạp ${data.importedCount ?? 0} dòng sản phẩm thành công.`);
      setSelectedCategory('');
      setSelectedColor('');
      setSelectedSize('');
      setPage(0);
      await Promise.all([loadFilters(), loadProducts()]);
    } catch {
      onNotify('Không thể tải file Excel lên máy chủ.');
    } finally {
      setUploadingExcel(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalMatched / PAGE_SIZE));
  const currentPreviewSrc =
    pendingImagePreview || (editingItem?.imageUrl ? editingItem.imageUrl : null);

  return (
    <div className="space-y-4">
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        className="hidden"
        onChange={(e) => void handleExcelFileChange(e)}
      />

      {/* Manager header + toolbar */}
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#D97706]">
              <Boxes className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Quản lý danh sách sản phẩm</h2>
              <p className="text-xs text-slate-500">
                Tổng kho{' '}
                <strong className="font-mono tabular-nums text-[#0F766E]">
                  {filters.totalProducts}
                </strong>{' '}
                mã hàng · {filters.categories.length} loại · {filters.colors.length} màu ·{' '}
                {filters.sizes.length} size
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkImagesOpen(true)}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 whitespace-nowrap"
            >
              <ImagePlus className="h-4 w-4 text-[#0F766E]" />
              Tải ảnh hàng loạt
            </button>
            <button
              type="button"
              disabled={uploadingExcel}
              onClick={() => excelInputRef.current?.click()}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              {uploadingExcel ? 'Đang nạp...' : 'Nạp Excel'}
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white transition hover:bg-[#0D5F59] active:scale-[0.98] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Thêm sản phẩm
            </button>
          </div>
        </div>

        {/* Search & compact filters */}
        <div className="grid gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm mã SP, SKU, tên hàng hoặc vị trí..."
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-9 text-sm text-slate-900 focus:border-[#0F766E] focus:bg-white focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label="Xóa từ khóa"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <select
            value={selectedCategory}
            onChange={(e) => {
              setSelectedCategory(e.target.value);
              setPage(0);
            }}
            aria-label="Lọc theo loại sản phẩm"
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F766E] focus:bg-white focus:outline-none sm:col-span-2"
          >
            <option value="">Tất cả loại</option>
            {filters.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={selectedColor}
            onChange={(e) => {
              setSelectedColor(e.target.value);
              setPage(0);
            }}
            aria-label="Lọc theo màu sắc"
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F766E] focus:bg-white focus:outline-none sm:col-span-2"
          >
            <option value="">Tất cả màu</option>
            {filters.colors.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={selectedSize}
            onChange={(e) => {
              setSelectedSize(e.target.value);
              setPage(0);
            }}
            aria-label="Lọc theo size"
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F766E] focus:bg-white focus:outline-none sm:col-span-2"
          >
            <option value="">Tất cả size</option>
            {filters.sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {/* List / Table */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
        {loading ? (
          <div className="py-14 text-center text-sm text-slate-500">Đang tải danh sách sản phẩm...</div>
        ) : items.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <Boxes className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-sm font-bold text-slate-900">
              {filters.totalProducts === 0
                ? 'Chưa có sản phẩm nào trong kho'
                : 'Không tìm thấy sản phẩm phù hợp'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {filters.totalProducts === 0
                ? 'Nhấn Thêm sản phẩm để tạo thủ công hoặc Nạp Excel để nhập hàng loạt.'
                : 'Hãy thử đổi từ khóa hoặc xóa bộ lọc đang chọn.'}
            </p>
            {filters.totalProducts === 0 && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D5F59]"
                >
                  <Plus className="h-4 w-4" />
                  Thêm sản phẩm
                </button>
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-4 w-4" />
                  Nạp Excel
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/80 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Sản phẩm</th>
                    <th className="px-3 py-3">Phân loại</th>
                    <th className="px-3 py-3">Seller SKU</th>
                    <th className="px-3 py-3 text-right">Tồn đầu</th>
                    <th className="px-3 py-3">Vị trí kệ</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => {
                    const showImg = Boolean(item.imageUrl) && !failedImages.has(item.id);
                    const locs = splitLocations(item.location);
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                              {showImg ? (
                                <img
                                  src={item.imageUrl!}
                                  alt={item.product_code || item.name}
                                  loading="lazy"
                                  onError={() =>
                                    setFailedImages((prev) => new Set(prev).add(item.id))
                                  }
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <ImageOff className="h-4 w-4 text-slate-300" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-mono text-xs font-bold text-[#0F766E]">
                                {item.product_code || '—'}
                              </p>
                              <p className="max-w-[240px] truncate text-sm font-medium text-slate-900">
                                {item.name || 'Chưa đặt tên'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">
                          {[item.category, item.color, item.size ? `Size ${item.size}` : '']
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-700">
                          {item.seller_sku || '—'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-slate-900">
                          {item.opening_stock}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {locs.length > 0 ? (
                              locs.map((loc) => (
                                <span
                                  key={loc}
                                  className="rounded-md bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B45309] ring-1 ring-amber-200/70"
                                >
                                  {loc}
                                </span>
                              ))
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-teal-50 hover:text-[#0F766E]"
                              title="Chỉnh sửa sản phẩm"
                              aria-label={`Sửa ${item.product_code || item.name}`}
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(item)}
                              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                              title="Xóa sản phẩm"
                              aria-label={`Xóa ${item.product_code || item.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {items.map((item) => {
                const showImg = Boolean(item.imageUrl) && !failedImages.has(item.id);
                const locs = splitLocations(item.location);
                return (
                  <li key={item.id} className="p-4 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                        {showImg ? (
                          <img
                            src={item.imageUrl!}
                            alt={item.product_code || item.name}
                            loading="lazy"
                            onError={() =>
                              setFailedImages((prev) => new Set(prev).add(item.id))
                            }
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImageOff className="h-5 w-5 text-slate-300" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-[#0F766E]">
                            {item.product_code || '—'}
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-700">
                            Tồn: {item.opening_stock}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-sm font-semibold text-slate-900">
                          {item.name || 'Chưa đặt tên'}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {[item.category, item.color, item.size ? `Size ${item.size}` : '']
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {locs.length > 0 && (
                          <>
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                            {locs.map((loc) => (
                              <span
                                key={loc}
                                className="rounded-md bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B45309] ring-1 ring-amber-200/70"
                              >
                                {loc}
                              </span>
                            ))}
                          </>
                        )}
                        {item.seller_sku && (
                          <span className="truncate font-mono text-[11px] text-slate-500">
                            SKU: {item.seller_sku}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E]"
                          aria-label={`Sửa ${item.product_code || item.name}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(item)}
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-red-600"
                          aria-label={`Xóa ${item.product_code || item.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Pagination */}
            {totalMatched > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
                <span className="tabular-nums">
                  Hiển thị {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalMatched)} /{' '}
                  {totalMatched}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Trước
                  </button>
                  <span className="px-2 font-mono tabular-nums">
                    {page + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page + 1 >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 disabled:opacity-40"
                  >
                    Sau
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Product Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={closeFormModal}
        >
          <div
            className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingItem ? 'Chỉnh sửa sản phẩm' : 'Thêm sản phẩm mới'}
                </h3>
                <p className="text-xs text-slate-500">
                  Cập nhật trực tiếp vào danh sách kho trên hệ thống.
                </p>
              </div>
              <button
                type="button"
                onClick={closeFormModal}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-4 space-y-3.5">
              {/* Image picker row */}
              <div className="flex items-center gap-3.5 rounded-xl bg-slate-50 p-3">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
                  {currentPreviewSrc ? (
                    <img
                      src={currentPreviewSrc}
                      alt="Xem trước ảnh sản phẩm"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <ImageOff className="h-6 w-6 text-slate-300" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={handleImagePick}
                    />
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {currentPreviewSrc ? 'Đổi ảnh' : 'Tải ảnh lên'}
                    </button>
                    {pendingImageFile && (
                      <span className="truncate text-[11px] font-medium text-[#0F766E]">
                        {pendingImageFile.name}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    PNG, JPG, WEBP tối đa 5 MB. Hoặc nhập tên file có sẵn trong bucket{' '}
                    <span className="font-mono">{STORAGE_BUCKETS.productImages}</span>.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Mã sản phẩm</label>
                  <input
                    type="text"
                    value={form.product_code}
                    onChange={(e) => setForm((f) => ({ ...f, product_code: e.target.value }))}
                    placeholder="VD: S233"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Seller SKU</label>
                  <input
                    type="text"
                    value={form.seller_sku}
                    onChange={(e) => setForm((f) => ({ ...f, seller_sku: e.target.value }))}
                    placeholder="VD: S233-REU-M"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Tên sản phẩm</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="VD: Áo sơ mi tay dài kaki"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Loại sản phẩm</label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    placeholder="VD: Sơ mi"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Màu sắc</label>
                  <input
                    type="text"
                    value={form.color}
                    onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                    placeholder="VD: Rêu"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Size</label>
                  <input
                    type="text"
                    value={form.size}
                    onChange={(e) => setForm((f) => ({ ...f, size: e.target.value }))}
                    placeholder="VD: M"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Tồn đầu</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={form.opening_stock}
                    onChange={(e) => setForm((f) => ({ ...f, opening_stock: e.target.value }))}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Vị trí kệ <span className="font-normal text-slate-400">(nhiều kệ: A1; B2)</span>
                  </label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                    placeholder="VD: A1-02; Kệ B3"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm focus:border-[#0F766E] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Tên file ảnh <span className="font-normal text-slate-400">(tùy chọn)</span>
                </label>
                <input
                  type="text"
                  value={form.image_file}
                  onChange={(e) => setForm((f) => ({ ...f, image_file: e.target.value }))}
                  placeholder="VD: s233_reu.jpg"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>

              {formError && (
                <div className="rounded-xl bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 ring-1 ring-red-200">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeFormModal}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] rounded-xl bg-[#0F766E] px-5 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:opacity-60"
                >
                  {saving ? 'Đang lưu...' : editingItem ? 'Lưu thay đổi' : 'Thêm sản phẩm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BulkProductImagesModal
        open={bulkImagesOpen}
        onClose={() => setBulkImagesOpen(false)}
        onComplete={(summaryMessage) => {
          onNotify(summaryMessage);
          void Promise.all([loadFilters(), loadProducts()]);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Xóa sản phẩm?"
        message={
          pendingDelete
            ? `Bạn chắc chắn muốn xóa sản phẩm ${pendingDelete.product_code || pendingDelete.name}${pendingDelete.seller_sku ? ` (${pendingDelete.seller_sku})` : ''}?`
            : ''
        }
        confirmLabel="Xóa"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
