import type { PackingRecord } from '../types/models.ts';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Format timestamp to dd/MM/yyyy HH:mm:ss */
export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Format timestamp to HH:mm:ss */
export function formatTimeOnly(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Start of local calendar day in epoch milliseconds */
export function startOfTodayMs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Normalize browser/MediaRecorder MIME types (including aliases/codecs) to canonical video/mp4, video/quicktime, or video/webm */
export function normalizeVideoMimeType(raw?: string | null): 'video/mp4' | 'video/quicktime' | 'video/webm' {
  const base = String(raw || '')
    .split(';')[0]
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  if (base.includes('quicktime') || base === 'video/mov') {
    return 'video/quicktime';
  }
  if (base.includes('mp4') || base.includes('m4v')) {
    return 'video/mp4';
  }
  return 'video/webm';
}

/** Build safe normalized filename: HOAN_<MA_DON_AN_TOAN>_<YYYYMMDD_HHMMSS>.<ext> */
export function buildReturnVideoFilename(code: string, mimeType: string, ts = Date.now()): string {
  const safeCode = code
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48) || 'KHONG_MA';

  const d = new Date(ts);
  const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  const canonical = normalizeVideoMimeType(mimeType);
  const ext = canonical === 'video/mp4' ? 'mp4' : canonical === 'video/quicktime' ? 'mov' : 'webm';
  return `HOAN_${safeCode}_${stamp}.${ext}`;
}

/** Render template replacing {code} */
export function applyOrderTemplate(template: string, code: string): string {
  return (template || 'Mã đơn: {code}').replaceAll('{code}', code.trim());
}

/** Format packing list matching PDF QT2 spec */
export function formatPackingExportList(records: PackingRecord[], isToday: boolean): string {
  const heading = isToday
    ? `Danh sách đóng gói hôm nay (${records.length} đơn):`
    : `Danh sách đóng gói (${records.length} đơn):`;

  if (records.length === 0) {
    return `${heading}\n(Chưa có đơn nào)`;
  }

  const lines = records.map((rec, i) => {
    const base = `${i + 1}. ${rec.orderCode} - ${rec.packerName} - ${formatDateTime(rec.packedAt)}`;
    return rec.note?.trim() ? `${base} | ${rec.note.trim()}` : base;
  });

  return `${heading}\n${lines.join('\n')}`;
}

/** Format seconds into mm:ss */
export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

/** Format byte size into readable MB / KB */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Allow only http:// or https:// URLs to prevent javascript:/data: injection */
export function getSafeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Detect Zalo / Facebook / Messenger in-app browsers */
export function isRestrictedInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Messenger|Zalo/i.test(ua);
}

/** Pick best supported MediaRecorder MIME type (prefer MP4 H.264/AAC on all devices for Zalo compatibility) */
export function pickSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/mp4';
  }
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=h264',
    'video/webm',
  ];

  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // continue checking next candidate
    }
  }
  return '';
}

/** Download a Blob cleanly without popup windows */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
