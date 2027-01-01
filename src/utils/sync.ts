import { db } from '../db/database.ts';
import type { PackingRecord, ScanRecord } from '../types/models.ts';
import { apiFetch } from './api.ts';
import { normalizeVideoMimeType } from './format.ts';

interface ServerScanDto {
  id: number;
  code: string;
  barcodeFormat: string;
  mode: 'QUICK_SHARE' | 'UNBOXING_RETURN';
  note: string;
  sharedTarget: string;
  videoDisplayName?: string;
  videoMimeType?: string;
  videoDurationSec: number;
  videoSizeBytes?: number;
  hasServerVideo?: boolean;
  canAccessVideo?: boolean;
  videoUrl?: string;
  createdAt: number;
  createdByUserId?: number | null;
  createdByUsername?: string;
  createdByName?: string;
  updatedByUsername?: string;
  updatedAt?: number | null;
  status?: 'active' | 'cancelled';
  cancelledByUsername?: string;
  cancelledAt?: number | null;
  cancelReason?: string;
  duplicateToday?: boolean;
  duplicateAllTime?: boolean;
  convertedToMp4?: boolean;
  remuxedToMp4?: boolean;
}

/** Save quick-share scan strictly online so actor identity and server clock are authoritative. */
export async function saveScanRecord(
  record: Omit<ScanRecord, 'id' | 'serverId' | 'synced'>
): Promise<{
  ok: boolean;
  record?: ScanRecord;
  duplicateToday?: boolean;
  duplicateAllTime?: boolean;
  error?: string;
}> {
  const cleanCode = record.code.trim();
  if (!navigator.onLine) {
    return {
      ok: false,
      error: 'Cần kết nối mạng để lưu lượt quét đúng người thao tác.',
    };
  }
  if (record.mode === 'UNBOXING_RETURN') {
    return {
      ok: false,
      error: 'Clip quay hoàn phải tải lên tệp video qua máy chủ.',
    };
  }

  try {
    const res = await apiFetch('/api/scans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: cleanCode,
        barcodeFormat: record.barcodeFormat,
        mode: record.mode,
        note: record.note,
        sharedTarget: record.sharedTarget,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || 'Không thể lưu lượt quét.' };
    }
    const data = (await res.json()) as ServerScanDto;
    const syncedRecord: ScanRecord = {
      ...record,
      code: data.code || cleanCode,
      serverId: data.id,
      createdAt: data.createdAt ?? record.createdAt,
      createdByUserId: data.createdByUserId,
      createdByUsername: data.createdByUsername,
      createdByName: data.createdByName,
      hasServerVideo: Boolean(data.hasServerVideo),
      canAccessVideo: Boolean(data.canAccessVideo),
      videoUrl: data.videoUrl,
      status: data.status ?? 'active',
      synced: 1,
    };
    const localId = await db.scanRecords.add(syncedRecord);
    return {
      ok: true,
      record: { ...syncedRecord, id: localId },
      duplicateToday: Boolean(data.duplicateToday),
      duplicateAllTime: Boolean(data.duplicateAllTime),
    };
  } catch {
    return {
      ok: false,
      error: 'Không kết nối được máy chủ để lưu lượt quét.',
    };
  }
}

/** Upload real recorded return clip video file to server storage (online-only). */
export async function uploadReturnClipRecord(input: {
  code: string;
  blob: Blob;
  displayName: string;
  mimeType: string;
  durationSec: number;
  thumbnail?: string;
  note?: string;
}): Promise<{
  ok: boolean;
  record?: ScanRecord;
  duplicateBlocked?: boolean;
  convertedToMp4?: boolean;
  remuxedToMp4?: boolean;
  error?: string;
}> {
  const cleanCode = input.code.trim();
  if (!navigator.onLine) {
    return {
      ok: false,
      error: 'Cần kết nối mạng để tải clip lên máy chủ. Không hỗ trợ tạo clip offline.',
    };
  }

  const formData = new FormData();
  const canonicalMime = normalizeVideoMimeType(input.mimeType || input.blob.type);
  const ext =
    canonicalMime === 'video/mp4'
      ? '.mp4'
      : canonicalMime === 'video/quicktime'
        ? '.mov'
        : '.webm';
  const safeName = input.displayName || `HOAN_${cleanCode}${ext}`;
  const uploadBlob =
    input.blob.type && input.blob.type.split(';')[0].trim().toLowerCase() === canonicalMime
      ? input.blob
      : new Blob([input.blob], { type: canonicalMime });
  formData.append('video', uploadBlob, safeName);
  formData.append('code', cleanCode);
  formData.append('videoDisplayName', safeName);
  formData.append('videoDurationSec', String(Math.max(0, Math.round(input.durationSec))));
  if (input.note) formData.append('note', input.note.trim());

  try {
    const res = await apiFetch('/api/scans/upload', {
      method: 'POST',
      body: formData,
    });
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        duplicateBlocked: true,
        error: body.error || `Mã đơn hoàn ${cleanCode} đã tồn tại. Không thể thêm trùng.`,
      };
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: body.error || 'Không thể tải clip lên máy chủ.',
      };
    }
    const data = (await res.json()) as ServerScanDto;
    const savedRecord: ScanRecord = {
      serverId: data.id,
      code: data.code || cleanCode,
      barcodeFormat: data.barcodeFormat || 'RETURN_VIDEO',
      mode: 'UNBOXING_RETURN',
      note: data.note || '',
      sharedTarget: data.sharedTarget || '',
      videoDisplayName: data.videoDisplayName || safeName,
      videoMimeType: data.videoMimeType || input.mimeType,
      videoDurationSec: data.videoDurationSec ?? input.durationSec,
      videoThumbnail: input.thumbnail,
      videoSizeBytes: data.videoSizeBytes ?? input.blob.size,
      hasServerVideo: Boolean(data.hasServerVideo),
      canAccessVideo: true,
      videoUrl: data.videoUrl || `/api/scans/${data.id}/video`,
      createdAt: data.createdAt,
      createdByUserId: data.createdByUserId,
      createdByUsername: data.createdByUsername,
      createdByName: data.createdByName,
      status: data.status ?? 'active',
      synced: 1,
    };
    const localId = await db.scanRecords.add(savedRecord);
    return {
      ok: true,
      record: { ...savedRecord, id: localId },
      convertedToMp4: Boolean(data.convertedToMp4),
      remuxedToMp4: Boolean(data.remuxedToMp4),
    };
  } catch {
    return {
      ok: false,
      error: 'Không kết nối được máy chủ khi tải clip lên.',
    };
  }
}

/** Update note / sharedTarget on SQLite first (online-only). */
export async function updateScanRecord(
  localId: number,
  patch: Partial<Pick<ScanRecord, 'note' | 'sharedTarget'>>
): Promise<{ ok: boolean; error?: string }> {
  const existing = await db.scanRecords.get(localId);
  if (!existing) return { ok: false, error: 'Không tìm thấy bản ghi' };

  if (!existing.serverId || !navigator.onLine) {
    return { ok: false, error: 'Cần kết nối mạng để cập nhật bản ghi.' };
  }

  try {
    const res = await apiFetch(`/api/scans/${existing.serverId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || 'Không thể cập nhật bản ghi' };
    }
    const data = (await res.json()) as Partial<ScanRecord>;
    await db.scanRecords.update(localId, {
      ...patch,
      updatedByUsername: data.updatedByUsername,
      updatedAt: data.updatedAt,
    });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ' };
  }
}

/** Delete/cancel scan record or clip on SQLite FIRST (owner/manager + reason + atomic audit + physical file delete), then remove locally. */
export async function deleteScanRecord(
  record: ScanRecord,
  reason = ''
): Promise<{ ok: boolean; error?: string; warning?: string }> {
  if (!navigator.onLine) {
    return {
      ok: false,
      error: 'Cần kết nối mạng để xóa clip/bản ghi và lưu nhật ký trên máy chủ.',
    };
  }
  let warning: string | undefined;
  if (record.serverId) {
    try {
      const res = await apiFetch(`/api/scans/${record.serverId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; warning?: string };
      if (!res.ok) {
        return {
          ok: false,
          error: body.error || 'Không thể xóa bản ghi/clip.',
        };
      }
      warning = body.warning;
    } catch {
      return {
        ok: false,
        error: 'Không kết nối được máy chủ để xóa bản ghi/clip.',
      };
    }
  }

  if (record.id !== undefined) {
    await db.scanRecords.delete(record.id);
  }
  return { ok: true, warning };
}

/** Save packing record strictly online so identity & duplicate checks are always authoritative on the server. */
export async function savePackingRecord(
  input: { orderCode: string; packerName: string; note: string; packedAt?: number }
): Promise<{
  ok: boolean;
  record?: PackingRecord;
  duplicateToday: boolean;
  duplicateAllTime: boolean;
  error?: string;
}> {
  const cleanCode = input.orderCode.trim();
  const cleanNote = input.note.trim();

  if (!navigator.onLine) {
    return {
      ok: false,
      duplicateToday: false,
      duplicateAllTime: false,
      error: 'Cần kết nối mạng để lưu đơn đóng gói. Không hỗ trợ tạo đơn offline.',
    };
  }

  try {
    const payload: { orderCode: string; note: string; packedAt?: number } = {
      orderCode: cleanCode,
      note: cleanNote,
    };
    if (typeof input.packedAt === 'number' && Number.isFinite(input.packedAt)) {
      payload.packedAt = Math.trunc(input.packedAt);
    }

    const res = await apiFetch('/api/packing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        duplicateToday?: boolean;
      };
      return {
        ok: false,
        duplicateToday: Boolean(body.duplicateToday),
        duplicateAllTime: true,
        error: body.error || `Mã đơn ${cleanCode} đã tồn tại. Không thể thêm trùng.`,
      };
    }
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        duplicateToday: false,
        duplicateAllTime: false,
        error: errBody.error || 'Không thể lưu đơn đóng gói.',
      };
    }
    const data = (await res.json()) as {
      id: number;
      packerName?: string;
      packedAt?: number;
      createdByUserId?: number | null;
      createdByUsername?: string;
      status?: 'active' | 'cancelled';
    };
    const syncedRecord: PackingRecord = {
      serverId: data.id,
      orderCode: cleanCode,
      packerName: data.packerName || input.packerName,
      packedAt: data.packedAt ?? Date.now(),
      note: cleanNote,
      createdByUserId: data.createdByUserId,
      createdByUsername: data.createdByUsername,
      status: data.status ?? 'active',
      synced: 1,
    };
    const localId = await db.packingRecords.add(syncedRecord);
    return {
      ok: true,
      record: { ...syncedRecord, id: localId },
      duplicateToday: false,
      duplicateAllTime: false,
    };
  } catch {
    return {
      ok: false,
      duplicateToday: false,
      duplicateAllTime: false,
      error: 'Không kết nối được máy chủ để lưu đơn đóng gói.',
    };
  }
}

/** Edit packing record note and optional packing time (owner or manager) on SQLite first, then update locally. */
export async function updatePackingRecordNote(
  record: PackingRecord,
  note: string,
  packedAt?: number
): Promise<{ ok: boolean; error?: string }> {
  const cleanNote = note.trim();
  if (!navigator.onLine || !record.serverId) {
    return { ok: false, error: 'Cần kết nối mạng để sửa đơn đóng gói.' };
  }
  try {
    const payload: { note: string; packedAt?: number } = { note: cleanNote };
    if (typeof packedAt === 'number' && Number.isFinite(packedAt)) {
      payload.packedAt = Math.trunc(packedAt);
    }
    const res = await apiFetch(`/api/packing/${record.serverId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || 'Không thể sửa đơn đóng gói.' };
    }
    const data = (await res.json()) as Partial<PackingRecord>;
    if (record.id !== undefined) {
      await db.packingRecords.update(record.id, {
        note: cleanNote,
        packedAt: typeof data.packedAt === 'number' ? data.packedAt : record.packedAt,
        updatedByUsername: data.updatedByUsername,
        updatedAt: data.updatedAt,
      });
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ.' };
  }
}

/** Cancel/delete packing record on SQLite first (manager-only + audit reason), then remove locally. */
export async function deletePackingRecord(
  record: PackingRecord,
  reason = ''
): Promise<{ ok: boolean; error?: string }> {
  if (!navigator.onLine) {
    return {
      ok: false,
      error: 'Cần kết nối mạng để hủy/xóa đơn đóng gói trên máy chủ.',
    };
  }
  if (record.serverId) {
    try {
      const res = await apiFetch(`/api/packing/${record.serverId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          error: body.error || 'Không thể hủy/xóa đơn đóng gói.',
        };
      }
    } catch {
      return {
        ok: false,
        error: 'Không kết nối được máy chủ để hủy/xóa đơn đóng gói.',
      };
    }
  }
  if (record.id !== undefined) {
    await db.packingRecords.delete(record.id);
  }
  return { ok: true };
}

/**
 * Pull-only reconciliation from authoritative SQLite server.
 * Offline creation of orders/clips is disabled to prevent identity misattribution during sync.
 */
export async function syncAllWithServer(): Promise<{ pushed: number; pulled: number; ok: boolean }> {
  if (!navigator.onLine) {
    return { pushed: 0, pulled: 0, ok: false };
  }

  let pulled = 0;

  try {
    // Drop any leftover unsynced offline records so stale data never appears or misattributes users
    const stalePacking = await db.packingRecords.where('synced').equals(0).toArray();
    for (const s of stalePacking) {
      if (s.id !== undefined) await db.packingRecords.delete(s.id);
    }
    const staleScans = await db.scanRecords.where('synced').equals(0).toArray();
    for (const s of staleScans) {
      if (s.id !== undefined) await db.scanRecords.delete(s.id);
    }

    // 1. Pull authoritative active packing records
    const packRes = await apiFetch('/api/packing?scope=all');
    if (packRes.ok) {
      const serverRows = (await packRes.json()) as Array<{
        id: number;
        orderCode: string;
        packerName: string;
        packedAt: number;
        note: string;
        createdByUserId?: number | null;
        createdByUsername?: string;
        updatedByUsername?: string;
        updatedAt?: number | null;
      }>;
      const serverIdSet = new Set(serverRows.map((r) => r.id));
      const localRows = await db.packingRecords.toArray();
      const byServerId = new Map<number, PackingRecord>();
      for (const r of localRows) {
        if (typeof r.serverId === 'number') {
          if (!serverIdSet.has(r.serverId) && r.id !== undefined) {
            await db.packingRecords.delete(r.id);
          } else {
            byServerId.set(r.serverId, r);
          }
        }
      }
      for (const row of serverRows) {
        const existing = byServerId.get(row.id);
        if (!existing) {
          await db.packingRecords.add({
            serverId: row.id,
            orderCode: row.orderCode,
            packerName: row.packerName,
            packedAt: row.packedAt,
            note: row.note,
            createdByUserId: row.createdByUserId,
            createdByUsername: row.createdByUsername,
            updatedByUsername: row.updatedByUsername,
            updatedAt: row.updatedAt,
            status: 'active',
            synced: 1,
          });
          pulled += 1;
        } else if (existing.id !== undefined) {
          await db.packingRecords.update(existing.id, {
            note: row.note,
            updatedByUsername: row.updatedByUsername,
            updatedAt: row.updatedAt,
            createdByUserId: row.createdByUserId,
            createdByUsername: row.createdByUsername,
            status: 'active',
          });
        }
      }
    }

    // 2. Pull authoritative active scan records & clip metadata
    const scanRes = await apiFetch('/api/scans');
    if (scanRes.ok) {
      const serverScans = (await scanRes.json()) as ServerScanDto[];
      const serverScanIdSet = new Set(serverScans.map((r) => r.id));
      const localScans = await db.scanRecords.toArray();
      const byServerId = new Map<number, ScanRecord>();
      for (const r of localScans) {
        if (typeof r.serverId === 'number') {
          if (!serverScanIdSet.has(r.serverId) && r.id !== undefined) {
            await db.scanRecords.delete(r.id);
          } else {
            byServerId.set(r.serverId, r);
          }
        }
      }
      for (const row of serverScans) {
        const existing = byServerId.get(row.id);
        if (!existing) {
          await db.scanRecords.add({
            serverId: row.id,
            code: row.code,
            barcodeFormat: row.barcodeFormat,
            mode: row.mode,
            note: row.note,
            sharedTarget: row.sharedTarget,
            videoDisplayName: row.videoDisplayName,
            videoMimeType: row.videoMimeType,
            videoDurationSec: row.videoDurationSec,
            videoSizeBytes: row.videoSizeBytes,
            hasServerVideo: Boolean(row.hasServerVideo),
            canAccessVideo: Boolean(row.canAccessVideo),
            videoUrl: row.videoUrl,
            createdAt: row.createdAt,
            createdByUserId: row.createdByUserId,
            createdByUsername: row.createdByUsername,
            createdByName: row.createdByName,
            updatedByUsername: row.updatedByUsername,
            updatedAt: row.updatedAt,
            status: 'active',
            synced: 1,
          });
          pulled += 1;
        } else if (existing.id !== undefined) {
          await db.scanRecords.update(existing.id, {
            note: row.note,
            sharedTarget: row.sharedTarget,
            videoDisplayName: row.videoDisplayName,
            videoMimeType: row.videoMimeType,
            videoDurationSec: row.videoDurationSec,
            videoSizeBytes: row.videoSizeBytes,
            hasServerVideo: Boolean(row.hasServerVideo),
            canAccessVideo: Boolean(row.canAccessVideo),
            videoUrl: row.videoUrl,
            updatedByUsername: row.updatedByUsername,
            updatedAt: row.updatedAt,
            createdByUserId: row.createdByUserId,
            createdByUsername: row.createdByUsername,
            createdByName: row.createdByName,
            status: 'active',
          });
        }
      }
    }

    return { pushed: 0, pulled, ok: true };
  } catch {
    return { pushed: 0, pulled, ok: false };
  }
}

/** Clear all active history (manager-only on server, online-only, records atomic audit log). */
export async function clearAllHistory(reason = ''): Promise<{ ok: boolean; error?: string }> {
  if (!navigator.onLine) {
    return { ok: false, error: 'Cần kết nối mạng để xóa toàn bộ lịch sử trên máy chủ.' };
  }
  try {
    const [scanRes, packRes] = await Promise.all([
      apiFetch('/api/scans', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() || 'Xóa toàn bộ lịch sử' }),
      }),
      apiFetch('/api/packing', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() || 'Xóa toàn bộ lịch sử' }),
      }),
    ]);
    if (!scanRes.ok || !packRes.ok) {
      return { ok: false, error: 'Chỉ quản lý mới có quyền xóa toàn bộ lịch sử.' };
    }
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ để xóa lịch sử.' };
  }
  await Promise.all([
    db.scanRecords.clear(),
    db.packingRecords.clear(),
  ]);
  return { ok: true };
}

export interface PackingExcelImportResult {
  ok: boolean;
  totalRowsInFile?: number;
  importedCount?: number;
  skippedDuplicates?: number;
  skippedInvalid?: number;
  skippedCancelled?: number;
  errors?: string[];
  error?: string;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function extractFilenameFromHeader(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const match = disposition.match(/filename="([^"]+)"/i);
  return match?.[1] ? match[1] : fallback;
}

/** Export filtered packed orders as an Excel (.xlsx) file from the server. */
export async function exportPackingExcel(params: {
  scope: 'today' | 'all';
  q?: string;
  packer?: string;
  includeCancelled?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  if (!navigator.onLine) {
    return { ok: false, error: 'Cần kết nối mạng để xuất file Excel.' };
  }
  const qs = new URLSearchParams();
  qs.set('scope', params.scope);
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.packer && params.packer !== 'ALL') qs.set('packer', params.packer);
  if (params.includeCancelled) qs.set('includeCancelled', '1');

  try {
    const res = await apiFetch(`/api/packing/export.xlsx?${qs.toString()}`);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || 'Không thể xuất file Excel.' };
    }
    const blob = await res.blob();
    const fallbackName = `danh_sach_dong_goi_${params.scope === 'today' ? 'hom_nay' : 'tat_ca'}.xlsx`;
    const filename = extractFilenameFromHeader(res.headers.get('Content-Disposition'), fallbackName);
    triggerBlobDownload(blob, filename);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ để xuất file Excel.' };
  }
}

/** Download a ready-to-fill sample Excel template for packed orders. */
export async function downloadPackingExcelTemplate(): Promise<{ ok: boolean; error?: string }> {
  if (!navigator.onLine) {
    return { ok: false, error: 'Cần kết nối mạng để tải file mẫu.' };
  }
  try {
    const res = await apiFetch('/api/packing/import-template.xlsx');
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: body.error || 'Không thể tải file mẫu.' };
    }
    const blob = await res.blob();
    const filename = extractFilenameFromHeader(
      res.headers.get('Content-Disposition'),
      'mau_nhap_dong_goi.xlsx'
    );
    triggerBlobDownload(blob, filename);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ để tải file mẫu.' };
  }
}

/** Import packed orders from an Excel (.xlsx / .xls) file and reconcile IndexedDB. */
export async function importPackingExcel(file: File): Promise<PackingExcelImportResult> {
  if (!navigator.onLine) {
    return { ok: false, error: 'Cần kết nối mạng để nhập file Excel.' };
  }
  if (file.size === 0) {
    return { ok: false, error: 'File Excel đang trống.' };
  }
  if (file.size > 15 * 1024 * 1024) {
    return { ok: false, error: 'File Excel vượt quá giới hạn 15 MB.' };
  }

  const allowedTypes = new Set([
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream',
  ]);
  const contentType = allowedTypes.has(file.type)
    ? file.type
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  try {
    const res = await apiFetch('/api/packing/import', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as PackingExcelImportResult;
    if (!res.ok) {
      return { ok: false, error: data.error || 'Không thể nhập file Excel.' };
    }
    if ((data.importedCount ?? 0) > 0) {
      await syncAllWithServer();
    }
    return { ...data, ok: true };
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ để nhập file Excel.' };
  }
}
