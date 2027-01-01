const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/** Remove Vietnamese diacritics and convert to ASCII-safe key segment */
function toAsciiSlug(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
}

/** Extract file extension lowercased (e.g. ".jpg") */
export function getImageExtension(filename: string): string {
  const base = extractBasename(filename);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

/** Extract filename stem without extension (e.g. "S233_reu") */
export function getFilenameStem(filename: string): string {
  const base = extractBasename(filename);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Extract plain basename from any path string (Unix or Windows slashes) */
export function extractBasename(raw: unknown): string {
  const s = String(raw ?? '').replace(/\u00a0/g, ' ').trim();
  if (!s) return '';
  const normalized = s.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  const base = parts[parts.length - 1] ?? '';
  if (!base || base === '.' || base === '..') return '';
  return base;
}

/**
 * Determine safe MIME type for a product image file.
 * Falls back to filename extension when the browser sends an empty file.type.
 */
export function resolveImageMime(file: { name?: string; type?: string }): string | null {
  const rawType = (file.type ?? '').trim().toLowerCase();
  if (rawType && Object.prototype.hasOwnProperty.call(MIME_TO_EXT, rawType)) {
    return rawType === 'image/jpg' ? 'image/jpeg' : rawType;
  }
  const ext = getImageExtension(file.name ?? '');
  return EXT_TO_MIME[ext] ?? null;
}

/**
 * Convert an uploaded filename into a safe storage key for Supabase Storage
 * (`product-images` bucket).
 *
 * - Keeps already-safe ASCII filenames untouched (e.g. "S233.jpg", "ao-01_M.png")
 *   so existing Excel `image_file` values match identically.
 * - Normalizes Vietnamese diacritics, spaces, and special characters to ASCII-safe names.
 * - Strictly allows only .jpg, .jpeg, .png, .webp extensions.
 */
export function toSafeProductImageKey(rawName: string, mimeFallback?: string | null): string | null {
  const base = extractBasename(rawName);
  if (!base) return null;

  const dot = base.lastIndexOf('.');
  let stem = dot > 0 ? base.slice(0, dot) : base;
  let ext = dot > 0 ? base.slice(dot).toLowerCase() : '';

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    const inferred = mimeFallback ? MIME_TO_EXT[mimeFallback.toLowerCase()] : '';
    if (!inferred) return null;
    ext = inferred;
  }

  const isAlreadySafe = /^[A-Za-z0-9._-]+$/.test(stem) && !stem.includes('..');
  const safeStem = isAlreadySafe ? stem : toAsciiSlug(stem);
  if (!safeStem) return null;

  return `${safeStem.slice(0, 140)}${ext}`;
}

/** Normalization key for case-insensitive matching against product_code / seller_sku / image_file */
export function normalizeMatchKey(raw: string): string {
  return toAsciiSlug(raw.trim()).toLowerCase();
}
