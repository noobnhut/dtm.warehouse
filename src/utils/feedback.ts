let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/** Play crisp 880Hz ~120ms beep using Web Audio API (matching PDF spec) */
export function playScanBeep(enabled: boolean): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.13);
  } catch {
    // Ignore audio errors when autoplay is blocked
  }
}

/** Play crisp two-tone chime when recording finishes or critical task completes */
export function playSuccessChime(enabled: boolean): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 660, start: 0, end: 0.11 },
      { freq: 990, start: 0.1, end: 0.28 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.16, now + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.end + 0.02);
    }
  } catch {
    // Ignore audio errors
  }
}

/** Show optional system notification when permitted (fails silently in unsupported WebViews) */
export function sendBrowserNotification(title: string, body: string): void {
  try {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/icon.svg', tag: title });
    }
  } catch {
    // Ignore notification errors (e.g. inside iOS Safari or iframe)
  }
}

export function mergeSharedTarget(current: string | undefined, next: 'ZALO' | 'MESSENGER' | 'CHOOSER'): string {
  const cur = (current || '').toUpperCase();
  if (next === 'CHOOSER') {
    if (cur === 'ZALO' || cur === 'MESSENGER' || cur === 'BOTH') return cur;
    return 'CHOOSER';
  }
  if (cur === 'BOTH') return 'BOTH';
  if ((cur === 'ZALO' && next === 'MESSENGER') || (cur === 'MESSENGER' && next === 'ZALO')) {
    return 'BOTH';
  }
  return next;
}

export function isVideoAlreadySent(sharedTarget: string | undefined): boolean {
  const t = (sharedTarget || '').toUpperCase();
  return t === 'ZALO' || t === 'MESSENGER' || t === 'BOTH' || t === 'CHOOSER';
}

export function formatScanFormatLabel(format: string | undefined): string {
  const f = (format || '').toUpperCase();
  if (f.includes('QR')) return 'mã QR';
  if (f.includes('HARDWARE')) return 'máy quét';
  if (f === 'MANUAL') return 'nhập tay';
  return 'mã vạch';
}

/** Trigger short haptic feedback on supported phones */
export function triggerVibration(enabled: boolean, pattern: number | number[] = 60): void {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors
  }
}

/** Copy text reliably with legacy textarea fallback */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Check if browser supports sharing File objects */
export function canShareFiles(files: File[]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

/** Share plain text using Web Share API (returns 'shared' | 'aborted' | 'unsupported') */
export async function sharePlainText(text: string, title = 'Quét Đơn'): Promise<'shared' | 'aborted' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  try {
    await navigator.share({ title, text });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'aborted';
    }
    return 'unsupported';
  }
}

/** Share video File objects using Web Share API L2 (no text field — 2-tap protocol) */
export async function shareVideoFiles(files: File[]): Promise<'shared' | 'aborted' | 'unsupported'> {
  if (!canShareFiles(files)) {
    return 'unsupported';
  }
  try {
    await navigator.share({ files });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'aborted';
    }
    return 'unsupported';
  }
}
