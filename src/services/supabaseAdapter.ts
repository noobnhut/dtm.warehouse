import type * as XLSXTypes from 'xlsx';
import {
  STORAGE_BUCKETS,
  usernameToSupabaseEmail,
} from '../config/apiConfig.ts';
import { getSupabaseClient } from '../config/supabase.ts';
import { resolveImageMime, toSafeProductImageKey } from '../utils/productImageName.ts';

interface ProfileRow {
  id: number;
  auth_user_id: string;
  display_name: string;
  username: string;
  avatar_path: string;
  role: 'quản lý' | 'nhân viên';
  is_active: boolean;
  must_change_password: boolean;
  created_by: number | null;
  created_at: string;
  updated_by: number | null;
  updated_at: string;
  deactivated_at: string | null;
  last_login_at: string | null;
}

interface PackingRow {
  id: number;
  order_code: string;
  packer_name: string;
  packed_at: string;
  note: string;
  created_by_user_id: number | null;
  created_by_username: string;
  updated_by_username: string;
  updated_at: string | null;
  status: 'active' | 'cancelled';
  cancelled_by_username: string;
  cancelled_at: string | null;
  cancel_reason: string;
}

interface ScanRow {
  id: number;
  code: string;
  barcode_format: string;
  mode: 'QUICK_SHARE' | 'UNBOXING_RETURN';
  note: string;
  shared_target: string;
  video_display_name: string | null;
  video_mime_type: string | null;
  video_duration_sec: number;
  video_storage_path: string;
  video_size_bytes: number;
  created_at: string;
  created_by_user_id: number | null;
  created_by_username: string;
  created_by_name: string;
  updated_by_username: string;
  updated_at: string | null;
  status: 'active' | 'cancelled';
  cancelled_by_username: string;
  cancelled_at: string | null;
  cancel_reason: string;
}

interface ProductRow {
  id: number;
  product_code: string;
  name: string;
  category: string;
  color: string;
  size: string;
  seller_sku: string;
  opening_stock: number;
  location: string;
  image_file: string;
}

const MIN_PACKED_AT_MS = Date.UTC(2020, 0, 1);
const MAX_FUTURE_DRIFT_MS = 24 * 60 * 60 * 1000;
const ALLOWED_TARGETS = new Set(['', 'ZALO', 'MESSENGER', 'BOTH']);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function toMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function startOfDayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function formatViDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function buildDateStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function sanitizeExcelText(value: unknown): string {
  const raw = String(value ?? '').replace(/\u00a0/g, ' ');
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function unescapeExcelText(value: unknown): string {
  const raw = String(value ?? '').replace(/\u00a0/g, ' ').trim();
  if (raw.length >= 2 && raw[0] === "'" && /^[=+\-@\t\r]/.test(raw[1])) {
    return raw.slice(1).trim();
  }
  return raw;
}

function escapeCsvCell(value: unknown): string {
  const safe = sanitizeExcelText(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

function normalizeHeaderKey(key: string): string {
  return key
    .replace(/^\uFEFF/, '')
    .replace(/\u00a0/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function pickRowValue(normalized: Map<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (normalized.has(alias)) {
      const val = normalized.get(alias);
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return val;
      }
    }
  }
  return '';
}

let xlsxPromise: Promise<typeof XLSXTypes> | null = null;
function loadXlsx(): Promise<typeof XLSXTypes> {
  if (!xlsxPromise) {
    xlsxPromise = import('xlsx');
  }
  return xlsxPromise;
}

function parseExcelPackedAt(
  XLSX: typeof XLSXTypes,
  raw: unknown,
  nowMs: number
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: nowMs };
  }
  let ts = NaN;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y >= 1970) {
      ts = new Date(
        parsed.y,
        parsed.m - 1,
        parsed.d,
        parsed.H ?? 0,
        parsed.M ?? 0,
        Math.floor(parsed.S ?? 0)
      ).getTime();
    }
  } else {
    const s = unescapeExcelText(raw);
    if (!s) return { ok: true, value: nowMs };
    const viMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (viMatch) {
      const day = Number(viMatch[1]);
      const month = Number(viMatch[2]);
      const year = Number(viMatch[3]);
      const hour = viMatch[4] ? Number(viMatch[4]) : 0;
      const minute = viMatch[5] ? Number(viMatch[5]) : 0;
      const second = viMatch[6] ? Number(viMatch[6]) : 0;
      const d = new Date(year, month - 1, day, hour, minute, second);
      if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
        ts = d.getTime();
      }
    } else {
      ts = Date.parse(s.match(/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}(:\d{2})?$/) ? s.replace(' ', 'T') : s);
    }
  }
  if (!Number.isFinite(ts)) return { ok: false, error: 'Thời gian đóng gói không hợp lệ' };
  const rounded = Math.trunc(ts);
  if (rounded < MIN_PACKED_AT_MS) return { ok: false, error: 'Thời gian đóng gói không được nhỏ hơn năm 2020' };
  if (rounded > nowMs + MAX_FUTURE_DRIFT_MS) return { ok: false, error: 'Thời gian đóng gói vượt quá 24 giờ trong tương lai' };
  return { ok: true, value: rounded };
}

function escapeIlike(raw: string): string {
  return raw.replace(/[%_,()*\\"'`\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function parseJsonBody(init: RequestInit): Record<string, unknown> {
  if (!init.body) return {};
  if (typeof init.body === 'string') {
    try {
      return JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

async function readBodyAsArrayBuffer(body: BodyInit | null | undefined): Promise<ArrayBuffer> {
  if (!body) return new ArrayBuffer(0);
  if (body instanceof ArrayBuffer) return body;
  if (ArrayBuffer.isView(body)) {
    const view = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    return view.slice().buffer;
  }
  if (body instanceof Blob) return body.arrayBuffer();
  return new ArrayBuffer(0);
}

const avatarUrlCache = new Map<string, { url: string | null; expiresAt: number }>();
const AVATAR_CACHE_TTL_MS = 45 * 60 * 1000;

function clearAvatarUrlCache(avatarPath?: string): void {
  if (avatarPath) {
    avatarUrlCache.delete(avatarPath);
  } else {
    avatarUrlCache.clear();
  }
}

async function getSignedAvatarUrl(avatarPath: string): Promise<string | null> {
  if (!avatarPath) return null;
  if (/^https?:\/\//i.test(avatarPath)) return avatarPath;
  const cached = avatarUrlCache.get(avatarPath);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }
  const supabase = getSupabaseClient();
  const { data } = await supabase.storage.from(STORAGE_BUCKETS.avatars).createSignedUrl(avatarPath, 3600);
  const url = data?.signedUrl ?? null;
  avatarUrlCache.set(avatarPath, { url, expiresAt: Date.now() + AVATAR_CACHE_TTL_MS });
  return url;
}

function cleanProductImageField(raw: unknown): string {
  const s = String(raw ?? '').replace(/\u00a0/g, ' ').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const normalized = s.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  const base = parts[parts.length - 1] ?? '';
  if (!base || base === '.' || base === '..') return '';
  return base;
}

async function getProductImageUrl(imageFile: string): Promise<string | null> {
  const clean = cleanProductImageField(imageFile);
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean)) return clean;
  const supabase = getSupabaseClient();
  const { data } = supabase.storage.from(STORAGE_BUCKETS.productImages).getPublicUrl(clean);
  return data?.publicUrl ?? null;
}

export async function getSignedClipUrl(storagePath: string, download = false): Promise<string | null> {
  if (!storagePath) return null;
  const supabase = getSupabaseClient();
  const { data } = await supabase.storage
    .from(STORAGE_BUCKETS.clips)
    .createSignedUrl(storagePath, 3600, download ? { download: true } : undefined);
  return data?.signedUrl ?? null;
}

async function getCurrentProfile(): Promise<ProfileRow | null> {
  const supabase = getSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle();
  const profile = data as ProfileRow | null;
  if (!profile || !profile.is_active) return null;
  return profile;
}

async function logAudit(
  actor: ProfileRow,
  entry: {
    action: string;
    entityType: string;
    entityId?: string | number | null;
    entityCode?: string;
    reason?: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    await supabase.from('audit_logs').insert({
      actor_user_id: actor.id,
      actor_username: actor.username,
      actor_display_name: actor.display_name,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId !== undefined && entry.entityId !== null ? String(entry.entityId) : '',
      entity_code: (entry.entityCode ?? '').slice(0, 160),
      reason: (entry.reason ?? '').slice(0, 400),
      details_json: entry.details ?? null,
    });
  } catch {
    // Non-blocking audit logging fallback
  }
}

async function toUserDto(p: ProfileRow) {
  return {
    id: p.id,
    displayName: p.display_name,
    username: p.username,
    avatarUrl: await getSignedAvatarUrl(p.avatar_path),
    role: p.role,
    isActive: p.is_active,
    mustChangePassword: p.must_change_password,
  };
}

function toPackingDto(row: PackingRow, viewer: ProfileRow) {
  const isManager = viewer.role === 'quản lý';
  const isOwner = row.created_by_user_id !== null && row.created_by_user_id === viewer.id;
  return {
    id: row.id,
    orderCode: row.order_code,
    packerName: row.packer_name,
    packedAt: toMs(row.packed_at),
    note: row.note,
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    updatedByUsername: isManager || isOwner ? row.updated_by_username : '',
    updatedAt: isManager || isOwner ? (row.updated_at ? toMs(row.updated_at) : null) : null,
    status: row.status,
    cancelledByUsername: isManager ? row.cancelled_by_username : '',
    cancelledAt: isManager ? (row.cancelled_at ? toMs(row.cancelled_at) : null) : null,
    cancelReason: isManager ? row.cancel_reason : '',
  };
}

async function toScanDto(row: ScanRow, viewer: ProfileRow) {
  const isManager = viewer.role === 'quản lý';
  const isOwner = row.created_by_user_id !== null && row.created_by_user_id === viewer.id;
  const canAccessVideo = isManager || isOwner;
  const hasServerVideo = Boolean(row.video_storage_path);
  const signedUrl = hasServerVideo && canAccessVideo
    ? await getSignedClipUrl(row.video_storage_path, false)
    : null;

  return {
    id: row.id,
    code: row.code,
    barcodeFormat: row.barcode_format,
    mode: row.mode,
    note: isManager || isOwner ? row.note : '',
    sharedTarget: row.shared_target || '',
    videoDisplayName: canAccessVideo ? row.video_display_name || undefined : undefined,
    videoMimeType: canAccessVideo ? row.video_mime_type || undefined : undefined,
    videoDurationSec: row.video_duration_sec || 0,
    videoSizeBytes: canAccessVideo ? Number(row.video_size_bytes || 0) : 0,
    hasServerVideo,
    canAccessVideo,
    videoUrl: signedUrl || undefined,
    createdAt: toMs(row.created_at),
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    createdByName: row.created_by_name,
    updatedByUsername: isManager || isOwner ? row.updated_by_username : '',
    updatedAt: isManager || isOwner ? (row.updated_at ? toMs(row.updated_at) : null) : null,
    status: row.status,
    cancelledByUsername: isManager ? row.cancelled_by_username : '',
    cancelledAt: isManager ? (row.cancelled_at ? toMs(row.cancelled_at) : null) : null,
    cancelReason: isManager ? row.cancel_reason : '',
  };
}

async function toProductDto(row: ProductRow) {
  return {
    id: row.id,
    product_code: row.product_code,
    name: row.name,
    category: row.category,
    color: row.color,
    size: row.size,
    seller_sku: row.seller_sku,
    opening_stock: row.opening_stock,
    location: row.location,
    image_file: row.image_file,
    imageUrl: await getProductImageUrl(row.image_file),
  };
}

function fileResponseFromWorkbook(XLSX: typeof XLSXTypes, wb: XLSXTypes.WorkBook, filename: string): Response {
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function validatePasswordBasic(password: string, username: string): string | null {
  if (password.length < 8) return 'Mật khẩu phải có ít nhất 8 ký tự.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Mật khẩu phải bao gồm cả chữ cái và chữ số.';
  }
  if (username && password.toLowerCase().includes(username.toLowerCase())) {
    return 'Mật khẩu không được chứa tên đăng nhập.';
  }
  return null;
}

/**
 * Drop-in Supabase adapter matching the app's existing `/api/*` REST contract.
 */
export async function supabaseApiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const rawUrl = typeof input === 'string' ? input : input.toString();
  const parsedUrl = new URL(rawUrl, 'http://local.app');
  const pathname = parsedUrl.pathname;
  const search = parsedUrl.searchParams;
  const method = (init.method ?? 'GET').toUpperCase();
  const supabase = getSupabaseClient();

  try {
    // -------------------------------------------------------------------------
    // AUTH
    // -------------------------------------------------------------------------
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = parseJsonBody(init);
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username || !password) {
        return jsonResponse({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu' }, 400);
      }
      const email = usernameToSupabaseEmail(username);
      const { error: authErr } = await supabase.auth.signInWithPassword({ email, password });
      if (authErr) {
        return jsonResponse({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, 401);
      }
      const profile = await getCurrentProfile();
      if (!profile) {
        await supabase.auth.signOut();
        return jsonResponse({ error: 'Tài khoản đã bị vô hiệu hóa hoặc chưa được cấp quyền.' }, 403);
      }
      await supabase
        .from('profiles')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', profile.id);
      return jsonResponse(await toUserDto(profile));
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      clearAvatarUrlCache();
      await supabase.auth.signOut();
      return jsonResponse({ ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const profile = await getCurrentProfile();
      if (!profile) return jsonResponse({ error: 'Chưa đăng nhập' }, 401);
      return jsonResponse(await toUserDto(profile));
    }

    // All routes below require an active authenticated Supabase session
    const user = await getCurrentProfile();
    if (!user) {
      return jsonResponse({ error: 'Chưa đăng nhập' }, 401);
    }
    const isManager = user.role === 'quản lý';

    // -------------------------------------------------------------------------
    // PROFILE
    // -------------------------------------------------------------------------
    if (pathname === '/api/profile' && method === 'PATCH') {
      const body = parseJsonBody(init);
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : '';
      if (!displayName) return jsonResponse({ error: 'Tên hiển thị không được để trống.' }, 400);
      const { data, error } = await supabase
        .from('profiles')
        .update({ display_name: displayName, updated_by: user.id, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toUserDto(data as ProfileRow));
    }

    if (pathname === '/api/profile/avatar' && method === 'POST') {
      const formData = init.body instanceof FormData ? init.body : null;
      const file = formData?.get('avatar');
      if (!(file instanceof File)) return jsonResponse({ error: 'Thiếu file ảnh đại diện.' }, 400);
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${user.auth_user_id}/avatar_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKETS.avatars)
        .upload(storagePath, file, { upsert: true, contentType: file.type });
      if (upErr) return jsonResponse({ error: upErr.message }, 400);
      const { data, error } = await supabase
        .from('profiles')
        .update({ avatar_path: storagePath, updated_by: user.id, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 400);
      clearAvatarUrlCache(storagePath);
      return jsonResponse(await toUserDto(data as ProfileRow));
    }

    if (pathname === '/api/profile/password' && method === 'POST') {
      const body = parseJsonBody(init);
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const policyErr = validatePasswordBasic(newPassword, user.username);
      if (policyErr) return jsonResponse({ error: policyErr }, 400);
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) return jsonResponse({ error: error.message }, 400);
      await supabase
        .from('profiles')
        .update({ must_change_password: false, updated_by: user.id, updated_at: new Date().toISOString() })
        .eq('id', user.id);
      return jsonResponse({ ok: true });
    }

    // -------------------------------------------------------------------------
    // PACKING
    // -------------------------------------------------------------------------
    if (pathname === '/api/packing/check-duplicate' && method === 'GET') {
      const orderCode = (search.get('orderCode') ?? '').trim();
      if (!orderCode) {
        return jsonResponse({ duplicateToday: false, duplicateAllTime: false, todayCount: 0, totalCount: 0, matches: [] });
      }
      const { data } = await supabase
        .from('packing_records')
        .select('*')
        .eq('status', 'active')
        .ilike('order_code', orderCode)
        .order('packed_at', { ascending: false })
        .limit(10);
      const matches = ((data ?? []) as PackingRow[]).filter(
        (r) => r.order_code.trim().toLowerCase() === orderCode.toLowerCase()
      );
      const todayMs = Date.parse(startOfDayIso());
      const todayCount = matches.filter((m) => toMs(m.packed_at) >= todayMs).length;
      return jsonResponse({
        duplicateToday: todayCount > 0,
        duplicateAllTime: matches.length > 0,
        todayCount,
        totalCount: matches.length,
        matches: matches.map((m) => ({
          id: m.id,
          orderCode: m.order_code,
          packerName: m.packer_name,
          packedAt: toMs(m.packed_at),
          status: 'active',
          ...(isManager || m.created_by_user_id === user.id ? { note: m.note } : {}),
        })),
      });
    }

    if (pathname === '/api/packing/export.csv' && method === 'GET') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xuất CSV' }, 403);
      const { data } = await supabase
        .from('packing_records')
        .select('*')
        .order('packed_at', { ascending: false })
        .limit(50000);
      const rows = (data ?? []) as PackingRow[];
      const header = ['STT', 'Mã đơn', 'Người gói', 'Tài khoản tạo', 'Thời gian đóng gói', 'Trạng thái', 'Ghi chú', 'Người hủy', 'Lý do hủy']
        .map(escapeCsvCell)
        .join(',');
      const lines = rows.map((r, idx) =>
        [
          idx + 1,
          r.order_code,
          r.packer_name,
          r.created_by_username,
          formatViDateTime(toMs(r.packed_at)),
          r.status === 'cancelled' ? 'Đã hủy' : 'Hoạt động',
          r.note,
          r.cancelled_by_username,
          r.cancel_reason,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
      return new Response(`\uFEFF${header}\n${lines.join('\n')}`, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="lich_su_dong_goi_${buildDateStamp()}.csv"`,
        },
      });
    }

    if (pathname === '/api/packing/export.xlsx' && method === 'GET') {
      const scope = search.get('scope') ?? 'all';
      const q = escapeIlike(search.get('q') ?? '');
      const packer = (search.get('packer') ?? '').trim();
      const includeCancelled = search.get('includeCancelled') === '1' || search.get('includeCancelled') === 'true';

      let query = supabase.from('packing_records').select('*').order('packed_at', { ascending: false }).limit(50000);
      if (!includeCancelled || !isManager) query = query.eq('status', 'active');
      if (scope === 'today') query = query.gte('packed_at', startOfDayIso());
      if (packer) query = query.eq('packer_name', packer);
      if (q) query = query.or(`order_code.ilike.%${q}%,packer_name.ilike.%${q}%,note.ilike.%${q}%`);

      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 400);
      const rows = (data ?? []) as PackingRow[];
      const headers = isManager
        ? ['STT', 'Mã đơn', 'Người gói', 'Tài khoản tạo', 'Thời gian đóng gói', 'Trạng thái', 'Ghi chú', 'Người hủy', 'Lý do hủy']
        : ['STT', 'Mã đơn', 'Người gói', 'Tài khoản tạo', 'Thời gian đóng gói', 'Trạng thái', 'Ghi chú'];
      const sheetData = rows.map((row, idx) => {
        const base: Record<string, string | number> = {
          STT: idx + 1,
          'Mã đơn': sanitizeExcelText(row.order_code),
          'Người gói': sanitizeExcelText(row.packer_name),
          'Tài khoản tạo': sanitizeExcelText(row.created_by_username),
          'Thời gian đóng gói': formatViDateTime(toMs(row.packed_at)),
          'Trạng thái': row.status === 'cancelled' ? 'Đã hủy' : 'Hoạt động',
          'Ghi chú': sanitizeExcelText(row.note),
        };
        if (isManager) {
          base['Người hủy'] = sanitizeExcelText(row.cancelled_by_username);
          base['Lý do hủy'] = sanitizeExcelText(row.cancel_reason);
        }
        return base;
      });
      const XLSX = await loadXlsx();
      const sheet = sheetData.length > 0 ? XLSX.utils.json_to_sheet(sheetData, { header: headers }) : XLSX.utils.aoa_to_sheet([headers]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet, 'Dong goi');
      await logAudit(user, { action: 'packing.export_excel', entityType: 'packing', details: { rowCount: rows.length, scope } });
      return fileResponseFromWorkbook(XLSX, wb, `danh_sach_dong_goi_${scope === 'today' ? 'hom_nay' : 'tat_ca'}_${buildDateStamp()}.xlsx`);
    }

    if (pathname === '/api/packing/import-template.xlsx' && method === 'GET') {
      const XLSX = await loadXlsx();
      const sampleRows = [
        { 'Mã đơn': 'SPXVN012345678901', 'Người gói': user.display_name, 'Thời gian đóng gói': formatViDateTime(Date.now()), 'Ghi chú': 'Hàng dễ vỡ (dòng mẫu)' },
        { 'Mã đơn': 'GHN987654321002', 'Người gói': user.display_name, 'Thời gian đóng gói': '', 'Ghi chú': 'Bỏ trống giờ sẽ lấy giờ hiện tại' },
      ];
      const sheet = XLSX.utils.json_to_sheet(sampleRows, { header: ['Mã đơn', 'Người gói', 'Thời gian đóng gói', 'Ghi chú'] });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet, 'Mau nhap dong goi');
      return fileResponseFromWorkbook(XLSX, wb, 'mau_nhap_dong_goi.xlsx');
    }

    if (pathname === '/api/packing/import' && method === 'POST') {
      const arrBuf = await readBodyAsArrayBuffer(init.body);
      if (arrBuf.byteLength === 0) return jsonResponse({ error: 'Chưa nhận được nội dung file Excel hợp lệ.' }, 400);
      const XLSX = await loadXlsx();
      const wb = XLSX.read(arrBuf, { type: 'array', cellDates: false });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) return jsonResponse({ error: 'File Excel không có sheet dữ liệu nào.' }, 400);
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
      if (rawRows.length === 0) return jsonResponse({ error: 'File Excel không có dòng dữ liệu nào.' }, 400);
      if (rawRows.length > 10000) return jsonResponse({ error: 'Số dòng vượt quá giới hạn (10.000 dòng).' }, 400);

      const { data: existing } = await supabase.from('packing_records').select('order_code').eq('status', 'active');
      const existingSet = new Set<string>(((existing ?? []) as Array<{ order_code: string }>).map((r) => r.order_code.trim().toLowerCase()));

      const nowMs = Date.now();
      const CODE_ALIASES = ['ma don', 'ma don hang', 'ma van don', 'order code', 'ordercode', 'code'];
      const PACKER_ALIASES = ['nguoi goi', 'nguoi dong goi', 'nhan vien', 'packer', 'packer name', 'packername'];
      const TIME_ALIASES = ['thoi gian dong goi', 'ngay dong goi', 'gio dong goi', 'thoi gian', 'packed at', 'packedat', 'date', 'time'];
      const NOTE_ALIASES = ['ghi chu', 'note', 'notes'];
      const STATUS_ALIASES = ['trang thai', 'status'];

      const toInsert: Array<Record<string, unknown>> = [];
      let skippedDuplicates = 0;
      let skippedInvalid = 0;
      let skippedCancelled = 0;
      const errors: string[] = [];

      for (let i = 0; i < rawRows.length; i += 1) {
        const rowNum = i + 2;
        const normalized = new Map<string, unknown>();
        for (const [k, v] of Object.entries(rawRows[i])) {
          const nk = normalizeHeaderKey(k);
          if (nk && !normalized.has(nk)) normalized.set(nk, v);
        }
        const statusStr = unescapeExcelText(pickRowValue(normalized, STATUS_ALIASES)).toLowerCase();
        if (statusStr && (statusStr === 'cancelled' || statusStr.includes('da huy') || statusStr.includes('đã hủy'))) {
          skippedCancelled += 1;
          continue;
        }
        const orderCode = unescapeExcelText(pickRowValue(normalized, CODE_ALIASES));
        if (!orderCode || orderCode.length > 120) {
          skippedInvalid += 1;
          if (errors.length < 15) errors.push(`Dòng ${rowNum}: Thiếu hoặc mã đơn quá dài`);
          continue;
        }
        const normCode = orderCode.toLowerCase();
        if (existingSet.has(normCode)) {
          skippedDuplicates += 1;
          if (errors.length < 15) errors.push(`Dòng ${rowNum}: Trùng mã đơn ${orderCode}`);
          continue;
        }
        const rawPacker = unescapeExcelText(pickRowValue(normalized, PACKER_ALIASES));
        const packerName = isManager && rawPacker ? rawPacker.slice(0, 80) : user.display_name;
        const note = unescapeExcelText(pickRowValue(normalized, NOTE_ALIASES)).slice(0, 500);
        const t = parseExcelPackedAt(XLSX, pickRowValue(normalized, TIME_ALIASES), nowMs);
        if (!t.ok) {
          skippedInvalid += 1;
          if (errors.length < 15) errors.push(`Dòng ${rowNum}: ${t.error}`);
          continue;
        }
        existingSet.add(normCode);
        toInsert.push({
          order_code: orderCode,
          packer_name: packerName,
          packed_at: new Date(t.value).toISOString(),
          note,
          created_by_user_id: user.id,
          created_by_username: user.username,
          status: 'active',
        });
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from('packing_records').insert(toInsert);
        if (insErr) return jsonResponse({ error: insErr.message }, 400);
      }

      await logAudit(user, {
        action: 'packing.import_excel',
        entityType: 'packing',
        details: { totalRowsInFile: rawRows.length, importedCount: toInsert.length, skippedDuplicates, skippedInvalid, skippedCancelled },
      });

      return jsonResponse({
        ok: true,
        totalRowsInFile: rawRows.length,
        importedCount: toInsert.length,
        skippedDuplicates,
        skippedInvalid,
        skippedCancelled,
        errors,
      });
    }

    if ((pathname === '/api/packing' || pathname === '/api/packing/today') && method === 'GET') {
      const scope = pathname.endsWith('/today') ? 'today' : search.get('scope') ?? 'all';
      const q = escapeIlike(search.get('q') ?? '');
      const packer = (search.get('packer') ?? '').trim();
      const includeCancelled = search.get('includeCancelled') === '1' || search.get('includeCancelled') === 'true';

      let query = supabase.from('packing_records').select('*').order('packed_at', { ascending: false }).limit(1000);
      if (!includeCancelled || !isManager) query = query.eq('status', 'active');
      if (scope === 'today') query = query.gte('packed_at', startOfDayIso());
      if (packer) query = query.eq('packer_name', packer);
      if (q) query = query.or(`order_code.ilike.%${q}%,packer_name.ilike.%${q}%,note.ilike.%${q}%`);

      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(((data ?? []) as PackingRow[]).map((r) => toPackingDto(r, user)));
    }

    if (pathname === '/api/packing' && method === 'POST') {
      const body = parseJsonBody(init);
      const orderCode = typeof body.orderCode === 'string' ? body.orderCode.trim() : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      const rawPackedAt = body.packedAt;
      const nowMs = Date.now();
      let packedAtMs = nowMs;
      if (typeof rawPackedAt === 'number' && Number.isFinite(rawPackedAt)) {
        packedAtMs = Math.trunc(rawPackedAt);
      }
      if (!orderCode || orderCode.length > 120) return jsonResponse({ error: 'Mã đơn không hợp lệ' }, 400);
      if (packedAtMs < MIN_PACKED_AT_MS || packedAtMs > nowMs + MAX_FUTURE_DRIFT_MS) {
        return jsonResponse({ error: 'Giờ đóng gói không hợp lệ' }, 400);
      }

      const { data, error } = await supabase
        .from('packing_records')
        .insert({
          order_code: orderCode,
          packer_name: user.display_name,
          packed_at: new Date(packedAtMs).toISOString(),
          note,
          created_by_user_id: user.id,
          created_by_username: user.username,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return jsonResponse({ error: `Mã đơn ${orderCode} đã tồn tại trong đóng gói. Không thể thêm trùng.`, code: 'DUPLICATE_ORDER_CODE', duplicateAllTime: true }, 409);
        }
        return jsonResponse({ error: error.message }, 400);
      }
      await logAudit(user, { action: 'packing.create', entityType: 'packing', entityId: (data as PackingRow).id, entityCode: orderCode, details: { note } });
      return jsonResponse({ ...toPackingDto(data as PackingRow, user), duplicateToday: false, duplicateAllTime: false, existingMatches: [] }, 201);
    }

    const packingIdMatch = pathname.match(/^\/api\/packing\/(\d+)$/);
    if (packingIdMatch && method === 'PATCH') {
      const id = Number(packingIdMatch[1]);
      const body = parseJsonBody(init);
      const patch: Record<string, unknown> = {
        updated_by_user_id: user.id,
        updated_by_username: user.username,
        updated_at: new Date().toISOString(),
      };
      if (typeof body.note === 'string') patch.note = body.note.trim().slice(0, 500);
      if (typeof body.packedAt === 'number' && Number.isFinite(body.packedAt)) {
        patch.packed_at = new Date(Math.trunc(body.packedAt)).toISOString();
      }
      const { data, error } = await supabase.from('packing_records').update(patch).eq('id', id).select('*').single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(toPackingDto(data as PackingRow, user));
    }

    if (packingIdMatch && method === 'DELETE') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền hủy đơn' }, 403);
      const id = Number(packingIdMatch[1]);
      const body = parseJsonBody(init);
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('packing_records')
        .update({
          status: 'cancelled',
          cancelled_by_user_id: user.id,
          cancelled_by_username: user.username,
          cancelled_at: nowIso,
          cancel_reason: reason,
          updated_by_user_id: user.id,
          updated_by_username: user.username,
          updated_at: nowIso,
        })
        .eq('id', id);
      if (error) return jsonResponse({ error: error.message }, 400);
      await logAudit(user, { action: 'packing.cancel', entityType: 'packing', entityId: id, reason });
      return jsonResponse({ deleted: true, cancelled: true, id });
    }

    if (pathname === '/api/packing' && method === 'DELETE') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xóa toàn bộ' }, 403);
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('packing_records')
        .update({ status: 'cancelled', cancelled_by_user_id: user.id, cancelled_by_username: user.username, cancelled_at: nowIso, cancel_reason: 'Xóa toàn bộ lịch sử' })
        .eq('status', 'active');
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ deleted: true });
    }

    // -------------------------------------------------------------------------
    // SCANS & RETURN CLIPS
    // -------------------------------------------------------------------------
    if (pathname === '/api/scans/check-duplicate' && method === 'GET') {
      const code = (search.get('code') ?? '').trim();
      const mode = search.get('mode') ?? '';
      if (!code) return jsonResponse({ duplicateToday: false, duplicateAllTime: false, todayCount: 0, totalCount: 0, matches: [] });
      let query = supabase.from('scan_records').select('*').eq('status', 'active').ilike('code', code).order('created_at', { ascending: false }).limit(10);
      if (mode === 'QUICK_SHARE' || mode === 'UNBOXING_RETURN') query = query.eq('mode', mode);
      const { data } = await query;
      const matches = ((data ?? []) as ScanRow[]).filter((r) => r.code.trim().toLowerCase() === code.toLowerCase());
      const todayMs = Date.parse(startOfDayIso());
      const todayCount = matches.filter((m) => toMs(m.created_at) >= todayMs).length;
      return jsonResponse({
        duplicateToday: todayCount > 0,
        duplicateAllTime: matches.length > 0,
        todayCount,
        totalCount: matches.length,
        matches: await Promise.all(matches.map((m) => toScanDto(m, user))),
      });
    }

    if (pathname === '/api/scans' && method === 'GET') {
      const mode = search.get('mode') ?? '';
      const includeCancelled = search.get('includeCancelled') === '1' || search.get('includeCancelled') === 'true';
      let query = supabase.from('scan_records').select('*').order('created_at', { ascending: false }).limit(1000);
      if (!includeCancelled || !isManager) query = query.eq('status', 'active');
      if (mode === 'QUICK_SHARE' || mode === 'UNBOXING_RETURN') query = query.eq('mode', mode);
      const { data, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 400);
      const rows = (data ?? []) as ScanRow[];
      return jsonResponse(await Promise.all(rows.map((r) => toScanDto(r, user))));
    }

    if (pathname === '/api/scans' && method === 'POST') {
      const body = parseJsonBody(init);
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const mode = body.mode === 'UNBOXING_RETURN' ? 'UNBOXING_RETURN' : 'QUICK_SHARE';
      if (!code || code.length > 120) return jsonResponse({ error: 'Thiếu mã đơn hợp lệ' }, 400);

      const isReturn = mode === 'UNBOXING_RETURN';
      const durationSec = isReturn
        ? Math.max(0, Math.round(Number(body.videoDurationSec ?? 0) || 0))
        : 0;
      const sizeBytes = isReturn
        ? Math.max(0, Math.round(Number(body.videoSizeBytes ?? 0) || 0))
        : 0;
      const displayName =
        isReturn && typeof body.videoDisplayName === 'string'
          ? body.videoDisplayName.trim().slice(0, 200)
          : null;
      const mimeType =
        isReturn && typeof body.videoMimeType === 'string'
          ? body.videoMimeType.trim().slice(0, 80)
          : null;

      const { data, error } = await supabase
        .from('scan_records')
        .insert({
          code,
          barcode_format: isReturn
            ? 'RETURN_VIDEO'
            : typeof body.barcodeFormat === 'string'
              ? body.barcodeFormat.slice(0, 40)
              : 'BARCODE',
          mode,
          note: typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '',
          shared_target:
            typeof body.sharedTarget === 'string' && ALLOWED_TARGETS.has(body.sharedTarget)
              ? body.sharedTarget
              : '',
          video_display_name: displayName,
          video_mime_type: mimeType,
          video_duration_sec: durationSec,
          video_storage_path: '',
          video_size_bytes: sizeBytes,
          created_by_user_id: user.id,
          created_by_username: user.username,
          created_by_name: user.display_name,
          status: 'active',
        })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return jsonResponse(
            {
              error: `Mã đơn hoàn ${code} đã tồn tại. Không thể quay trùng.`,
              code: 'DUPLICATE_ORDER_CODE',
              duplicateAllTime: true,
            },
            409
          );
        }
        return jsonResponse({ error: error.message }, 400);
      }
      return jsonResponse(await toScanDto(data as ScanRow, user), 201);
    }

    if (pathname === '/api/scans/upload' && method === 'POST') {
      const formData = init.body instanceof FormData ? init.body : null;
      const file = formData?.get('video');
      const code = String(formData?.get('code') ?? '').trim();
      const note = String(formData?.get('note') ?? '').trim().slice(0, 500);
      const durationSec = Math.max(0, Math.round(Number(formData?.get('videoDurationSec') ?? 0) || 0));
      if (!(file instanceof File) || !code) return jsonResponse({ error: 'Thiếu mã đơn hoặc tệp video.' }, 400);

      const ext = file.name.toLowerCase().endsWith('.mov') ? 'mov' : file.name.toLowerCase().endsWith('.webm') ? 'webm' : 'mp4';
      const storagePath = `${user.auth_user_id}/${Date.now()}_${code.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKETS.clips)
        .upload(storagePath, file, { upsert: false, contentType: file.type || 'video/mp4' });
      if (upErr) return jsonResponse({ error: upErr.message }, 400);

      const { data, error } = await supabase
        .from('scan_records')
        .insert({
          code,
          barcode_format: 'RETURN_VIDEO',
          mode: 'UNBOXING_RETURN',
          note,
          video_display_name: String(formData?.get('videoDisplayName') ?? file.name).slice(0, 200),
          video_mime_type: file.type || 'video/mp4',
          video_duration_sec: durationSec,
          video_storage_path: storagePath,
          video_size_bytes: file.size,
          created_by_user_id: user.id,
          created_by_username: user.username,
          created_by_name: user.display_name,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) {
        await supabase.storage.from(STORAGE_BUCKETS.clips).remove([storagePath]);
        if (error.code === '23505') return jsonResponse({ error: `Mã đơn hoàn ${code} đã tồn tại.` }, 409);
        return jsonResponse({ error: error.message }, 400);
      }
      return jsonResponse(await toScanDto(data as ScanRow, user), 201);
    }

    const scanIdMatch = pathname.match(/^\/api\/scans\/(\d+)$/);
    if (scanIdMatch && method === 'PATCH') {
      const id = Number(scanIdMatch[1]);
      const body = parseJsonBody(init);
      const patch: Record<string, unknown> = {
        updated_by_user_id: user.id,
        updated_by_username: user.username,
        updated_at: new Date().toISOString(),
      };
      if (typeof body.note === 'string') patch.note = body.note.trim().slice(0, 500);
      if (typeof body.sharedTarget === 'string' && ALLOWED_TARGETS.has(body.sharedTarget)) patch.shared_target = body.sharedTarget;
      const { data, error } = await supabase.from('scan_records').update(patch).eq('id', id).select('*').single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toScanDto(data as ScanRow, user));
    }

    if (scanIdMatch && method === 'DELETE') {
      const id = Number(scanIdMatch[1]);
      const body = parseJsonBody(init);
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
      const { data: existing } = await supabase.from('scan_records').select('*').eq('id', id).maybeSingle();
      if (!existing) return jsonResponse({ error: 'Không tìm thấy bản ghi' }, 404);
      const row = existing as ScanRow;
      if (row.video_storage_path) {
        await supabase.storage.from(STORAGE_BUCKETS.clips).remove([row.video_storage_path]);
      }
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('scan_records')
        .update({
          status: 'cancelled',
          video_storage_path: '',
          cancelled_by_user_id: user.id,
          cancelled_by_username: user.username,
          cancelled_at: nowIso,
          cancel_reason: reason,
        })
        .eq('id', id);
      if (error) return jsonResponse({ error: error.message }, 400);
      await logAudit(user, { action: 'scan.cancel', entityType: 'scan', entityId: id, entityCode: row.code, reason });
      return jsonResponse({ deleted: true, cancelled: true, id });
    }

    if (pathname === '/api/scans' && method === 'DELETE') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xóa toàn bộ' }, 403);
      const nowIso = new Date().toISOString();
      await supabase
        .from('scan_records')
        .update({ status: 'cancelled', cancelled_by_user_id: user.id, cancelled_by_username: user.username, cancelled_at: nowIso, cancel_reason: 'Xóa toàn bộ lịch sử' })
        .eq('status', 'active');
      return jsonResponse({ deleted: true });
    }

    // -------------------------------------------------------------------------
    // PRODUCTS
    // -------------------------------------------------------------------------
    if (pathname === '/api/products/filters' && method === 'GET') {
      const { data } = await supabase.from('products').select('category, color, size');
      const rows = (data ?? []) as Array<{ category: string; color: string; size: string }>;
      const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
      const colors = [...new Set(rows.map((r) => r.color).filter(Boolean))].sort();
      const sizes = [...new Set(rows.map((r) => r.size).filter(Boolean))].sort();
      return jsonResponse({ categories, colors, sizes, totalProducts: rows.length });
    }

    if (pathname === '/api/products' && method === 'GET') {
      const q = escapeIlike(search.get('q') ?? '');
      const category = (search.get('category') ?? '').trim();
      const color = (search.get('color') ?? '').trim();
      const size = (search.get('size') ?? '').trim();
      const limit = Math.min(200, Math.max(1, Number(search.get('limit')) || 100));
      const offset = Math.max(0, Number(search.get('offset')) || 0);

      let query = supabase.from('products').select('*', { count: 'exact' }).range(offset, offset + limit - 1).order('product_code');
      if (q) query = query.or(`product_code.ilike.%${q}%,name.ilike.%${q}%,seller_sku.ilike.%${q}%,location.ilike.%${q}%`);
      if (category) query = query.eq('category', category);
      if (color) query = query.eq('color', color);
      if (size) query = query.eq('size', size);

      const { data, count, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({
        total: count ?? 0,
        limit,
        offset,
        items: await Promise.all(((data ?? []) as ProductRow[]).map(toProductDto)),
      });
    }

    if (pathname === '/api/products' && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền thêm sản phẩm' }, 403);
      const body = parseJsonBody(init);
      const { data, error } = await supabase
        .from('products')
        .insert({
          product_code: String(body.product_code ?? '').trim(),
          name: String(body.name ?? '').trim(),
          category: String(body.category ?? '').trim(),
          color: String(body.color ?? '').trim(),
          size: String(body.size ?? '').trim(),
          seller_sku: String(body.seller_sku ?? '').trim(),
          opening_stock: Number(body.opening_stock) || 0,
          location: String(body.location ?? '').trim(),
          image_file: cleanProductImageField(body.image_file),
        })
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toProductDto(data as ProductRow), 201);
    }

    if (pathname === '/api/products/image-match-index' && method === 'GET') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền tải ảnh hàng loạt' }, 403);
      const items: Array<{ id: number; product_code: string; seller_sku: string; image_file: string }> = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('products')
          .select('id, product_code, seller_sku, image_file')
          .order('id')
          .range(from, from + PAGE - 1);
        if (error) return jsonResponse({ error: error.message }, 400);
        const batch = (data ?? []) as Array<{ id: number; product_code: string; seller_sku: string; image_file: string }>;
        items.push(...batch);
        if (batch.length < PAGE) break;
      }
      return jsonResponse({ items });
    }

    if (pathname === '/api/products/images/upload-one' && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền tải ảnh sản phẩm' }, 403);
      const formData = init.body instanceof FormData ? init.body : null;
      const file = formData?.get('image');
      if (!(file instanceof File)) return jsonResponse({ error: 'Thiếu file ảnh.' }, 400);
      if (file.size > 5 * 1024 * 1024) return jsonResponse({ error: 'Ảnh vượt quá 5 MB.' }, 413);
      const mime = resolveImageMime(file);
      if (!mime) return jsonResponse({ error: 'Chỉ hỗ trợ ảnh PNG, JPG, WEBP.' }, 400);
      const requestedName = String(formData?.get('filename') ?? file.name ?? '').trim();
      const storagePath = toSafeProductImageKey(requestedName || file.name, mime);
      if (!storagePath) return jsonResponse({ error: 'Tên file ảnh không hợp lệ.' }, 400);

      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKETS.productImages)
        .upload(storagePath, file, {
          upsert: true,
          contentType: mime,
          cacheControl: '31536000',
        });
      if (upErr) return jsonResponse({ error: upErr.message }, 400);

      const { data: urlData } = supabase.storage
        .from(STORAGE_BUCKETS.productImages)
        .getPublicUrl(storagePath);
      return jsonResponse({
        filename: storagePath,
        storagePath,
        publicUrl: urlData?.publicUrl ?? null,
      });
    }

    if (pathname === '/api/products/images/link' && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền cập nhật ảnh sản phẩm' }, 403);
      const body = parseJsonBody(init);
      const rawLinks = Array.isArray(body.links) ? body.links : [];
      const byFilename = new Map<string, number[]>();
      for (const entry of rawLinks) {
        if (!entry || typeof entry !== 'object') continue;
        const id = Number((entry as Record<string, unknown>).id);
        const rawFile = cleanProductImageField((entry as Record<string, unknown>).image_file);
        if (!Number.isInteger(id) || id <= 0 || !rawFile) continue;
        const list = byFilename.get(rawFile);
        if (list) list.push(id);
        else byFilename.set(rawFile, [id]);
      }

      let updatedCount = 0;
      const CHUNK = 200;
      for (const [filename, ids] of byFilename.entries()) {
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const { error } = await supabase
            .from('products')
            .update({ image_file: filename })
            .in('id', slice);
          if (error) return jsonResponse({ error: error.message }, 400);
          updatedCount += slice.length;
        }
      }
      return jsonResponse({ ok: true, updatedCount });
    }

    const prodIdMatch = pathname.match(/^\/api\/products\/(\d+)$/);
    if (prodIdMatch && method === 'PUT') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền sửa sản phẩm' }, 403);
      const id = Number(prodIdMatch[1]);
      const body = parseJsonBody(init);
      const { data, error } = await supabase
        .from('products')
        .update({
          product_code: String(body.product_code ?? '').trim(),
          name: String(body.name ?? '').trim(),
          category: String(body.category ?? '').trim(),
          color: String(body.color ?? '').trim(),
          size: String(body.size ?? '').trim(),
          seller_sku: String(body.seller_sku ?? '').trim(),
          opening_stock: Number(body.opening_stock) || 0,
          location: String(body.location ?? '').trim(),
          image_file: cleanProductImageField(body.image_file),
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toProductDto(data as ProductRow));
    }

    if (prodIdMatch && method === 'DELETE') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xóa sản phẩm' }, 403);
      const id = Number(prodIdMatch[1]);
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ deleted: true, id });
    }

    const prodImgMatch = pathname.match(/^\/api\/products\/(\d+)\/image$/);
    if (prodImgMatch && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền đổi ảnh sản phẩm' }, 403);
      const id = Number(prodImgMatch[1]);
      const formData = init.body instanceof FormData ? init.body : null;
      const file = formData?.get('image');
      if (!(file instanceof File)) return jsonResponse({ error: 'Thiếu file ảnh.' }, 400);
      const mime = file.type && file.type.startsWith('image/')
        ? file.type
        : /\.png$/i.test(file.name)
          ? 'image/png'
          : /\.webp$/i.test(file.name)
            ? 'image/webp'
            : 'image/jpeg';
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `sp_${id}_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKETS.productImages)
        .upload(storagePath, file, {
          upsert: true,
          contentType: mime,
          cacheControl: '31536000',
        });
      if (upErr) return jsonResponse({ error: upErr.message }, 400);
      const { data, error } = await supabase.from('products').update({ image_file: storagePath }).eq('id', id).select('*').single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toProductDto(data as ProductRow));
    }

    if (pathname === '/api/products/import' && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền nhập sản phẩm' }, 403);
      const arrBuf = await readBodyAsArrayBuffer(init.body);
      const XLSX = await loadXlsx();
      const wb = XLSX.read(arrBuf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const clean = (v: unknown) => String(v ?? '').replace(/\u00a0/g, ' ').trim();
      const mapped = rows
        .map((r) => {
          const normalized = new Map<string, unknown>();
          for (const [k, v] of Object.entries(r)) {
            const nk = normalizeHeaderKey(k);
            if (nk && !normalized.has(nk)) normalized.set(nk, v);
          }
          const get = (aliases: string[]) => clean(pickRowValue(normalized, aliases));
          return {
            product_code: get(['ma san pham', 'ma sp', 'product code', 'product_code']),
            name: get(['ten san pham', 'ten sp', 'name']),
            category: get(['loai san pham', 'danh muc', 'category']),
            color: get(['mau', 'mau sac', 'color']),
            size: get(['size', 'kich co']),
            seller_sku: get(['seller sku ma tren san', 'seller sku', 'sku', 'seller_sku']),
            opening_stock: Number(get(['ton dau', 'ton kho', 'opening stock', 'opening_stock']).replace(/,/g, '')) || 0,
            location: get(['vi tri', 'ke', 'location']),
            image_file: cleanProductImageField(
              pickRowValue(normalized, ['ten file anh', 'file anh', 'hinh anh', 'anh', 'image file', 'image url', 'image'])
            ),
          };
        })
        .filter((r) => r.product_code || r.name || r.seller_sku);

      await supabase.from('products').delete().neq('id', 0);
      const CHUNK_SIZE = 500;
      for (let i = 0; i < mapped.length; i += CHUNK_SIZE) {
        const chunk = mapped.slice(i, i + CHUNK_SIZE);
        const { error } = await supabase.from('products').insert(chunk);
        if (error) return jsonResponse({ error: error.message }, 400);
      }
      return jsonResponse({ ok: true, importedCount: mapped.length, totalRowsInFile: rows.length });
    }

    // -------------------------------------------------------------------------
    // USERS (manager only; Auth creation/reset via Edge Function "admin-users")
    // -------------------------------------------------------------------------
    if (pathname === '/api/users' && method === 'GET') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xem tài khoản' }, 403);
      const { data, error } = await supabase.from('profiles').select('*').order('is_active', { ascending: false }).order('id');
      if (error) return jsonResponse({ error: error.message }, 400);
      const rows = (data ?? []) as ProfileRow[];
      const items = await Promise.all(
        rows.map(async (u) => ({
          id: u.id,
          displayName: u.display_name,
          username: u.username,
          avatarUrl: await getSignedAvatarUrl(u.avatar_path),
          role: u.role,
          isActive: u.is_active,
          mustChangePassword: u.must_change_password,
          createdAt: toMs(u.created_at),
          updatedAt: toMs(u.updated_at),
          deactivatedAt: u.deactivated_at ? toMs(u.deactivated_at) : null,
          lastLoginAt: u.last_login_at ? toMs(u.last_login_at) : null,
          relatedCount: 0,
        }))
      );
      return jsonResponse(items);
    }

    const invokeAdminUsers = async (payload: Record<string, unknown>): Promise<
      | { ok: true; data: unknown }
      | { ok: false; error: string; status: number }
    > => {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      const { data, error } = await supabase.functions.invoke('admin-users', {
        body: payload,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      if (!error) return { ok: true, data };

      const errObj = error as { name?: string; message?: string; context?: unknown };
      let status = 500;
      let detail = '';
      if (errObj.context instanceof Response) {
        status = errObj.context.status || 500;
        const cloned = errObj.context.clone();
        const jsonBody = (await cloned.json().catch(() => null)) as
          | { error?: unknown; message?: unknown; msg?: unknown }
          | null;
        if (jsonBody) {
          detail = String(jsonBody.error ?? jsonBody.message ?? jsonBody.msg ?? '').trim();
        } else {
          detail = (await errObj.context.text().catch(() => '')).trim().slice(0, 200);
        }
      }

      if (status === 404) {
        return {
          ok: false,
          status: 404,
          error: 'Không tìm thấy Edge Function "admin-users" trên Supabase. Kiểm tra đúng tên function khi deploy.',
        };
      }
      if (detail) {
        return { ok: false, status, error: detail };
      }
      if (errObj.name === 'FunctionsFetchError') {
        const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
        console.error('[admin-users] FunctionsFetchError:', error);
        return {
          ok: false,
          status: 502,
          error: `Không kết nối được Edge Function "admin-users" từ ${currentOrigin || 'trình duyệt'}. Kiểm tra: (1) Đã dán code mới & Deploy lại function tên đúng "admin-users", (2) Tạm xóa/cập nhật ALLOWED_ORIGIN cho khớp domain hiện tại, (3) Nếu dùng khóa mới (sb_publishable), thử tắt tạm Verify JWT trên Dashboard.`,
        };
      }
      return {
        ok: false,
        status,
        error: errObj.message || 'Lỗi gọi Edge Function admin-users trên Supabase.',
      };
    };

    if (pathname === '/api/users' && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền tạo tài khoản' }, 403);
      const body = parseJsonBody(init);
      const result = await invokeAdminUsers({ action: 'create_user', ...body });
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      const createdProfile = (result.data as { user?: ProfileRow } | null)?.user;
      if (createdProfile) {
        return jsonResponse(await toUserDto(createdProfile), 201);
      }
      return jsonResponse(result.data, 201);
    }

    const userResetMatch = pathname.match(/^\/api\/users\/(\d+)\/reset-password$/);
    if (userResetMatch && method === 'POST') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền đặt lại mật khẩu' }, 403);
      const body = parseJsonBody(init);
      const result = await invokeAdminUsers({
        action: 'reset_password',
        profileId: Number(userResetMatch[1]),
        newPassword: body.newPassword,
      });
      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result.data);
    }

    const userIdMatch = pathname.match(/^\/api\/users\/(\d+)$/);
    if (userIdMatch && method === 'PATCH') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền sửa tài khoản' }, 403);
      const id = Number(userIdMatch[1]);
      const body = parseJsonBody(init);
      const patch: Record<string, unknown> = { updated_by: user.id, updated_at: new Date().toISOString() };
      if (typeof body.displayName === 'string') patch.display_name = body.displayName.trim().slice(0, 60);
      if (body.role === 'quản lý' || body.role === 'nhân viên') patch.role = body.role;
      if (typeof body.isActive === 'boolean') {
        patch.is_active = body.isActive;
        patch.deactivated_at = body.isActive ? null : new Date().toISOString();
      }
      const { data, error } = await supabase.from('profiles').update(patch).eq('id', id).select('*').single();
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(await toUserDto(data as ProfileRow));
    }

    if (userIdMatch && method === 'DELETE') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xóa tài khoản' }, 403);
      const id = Number(userIdMatch[1]);
      if (id === user.id) return jsonResponse({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' }, 400);
      const { error } = await supabase.from('profiles').delete().eq('id', id);
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ deleted: true, id });
    }

    // -------------------------------------------------------------------------
    // AUDIT LOGS
    // -------------------------------------------------------------------------
    if (pathname === '/api/audit-logs' && method === 'GET') {
      if (!isManager) return jsonResponse({ error: 'Chỉ quản lý mới có quyền xem nhật ký' }, 403);
      const action = (search.get('action') ?? '').trim();
      const entityType = (search.get('entityType') ?? '').trim();
      const q = escapeIlike(search.get('q') ?? '');
      const limit = Math.min(200, Math.max(1, Number(search.get('limit')) || 50));
      const offset = Math.max(0, Number(search.get('offset')) || 0);

      let query = supabase
        .from('audit_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
      if (action) query = query.eq('action', action);
      if (entityType) query = query.eq('entity_type', entityType);
      if (q) query = query.or(`actor_username.ilike.%${q}%,actor_display_name.ilike.%${q}%,entity_code.ilike.%${q}%,reason.ilike.%${q}%`);

      const { data, count, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 400);
      const items = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: r.id,
        actorUserId: r.actor_user_id,
        actorUsername: r.actor_username,
        actorDisplayName: r.actor_display_name,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        entityCode: r.entity_code,
        reason: r.reason,
        details: r.details_json ?? null,
        ipAddress: r.ip_address ?? '',
        createdAt: toMs(String(r.created_at ?? '')),
      }));
      return jsonResponse({ total: count ?? 0, limit, offset, items });
    }

    return jsonResponse({ error: `Chưa hỗ trợ API Supabase cho: ${method} ${pathname}` }, 404);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase' },
      500
    );
  }
}
