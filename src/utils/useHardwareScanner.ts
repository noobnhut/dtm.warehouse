import { useEffect, useRef } from 'react';

interface UseHardwareScannerOptions {
  enabled?: boolean;
  onScan: (code: string) => void;
  minLength?: number;
  maxGapMs?: number;
}

/**
 * Listens for USB / Bluetooth HID barcode & QR scanners.
 * Hardware scanners emulate very rapid keystrokes (< ~65ms apart) ending with Enter or Tab.
 * Ignores normal human typing inside text inputs, textareas, and contentEditable elements.
 */
export function useHardwareScanner({
  enabled = true,
  onScan,
  minLength = 3,
  maxGapMs = 65,
}: UseHardwareScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const bufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const clearBuffer = () => {
      bufferRef.current = '';
      lastKeyTimeRef.current = 0;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return target.isContentEditable;
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;

      // Never hijack typing when user is intentionally inside an editable field
      if (isEditableElement(ev.target)) {
        clearBuffer();
        return;
      }

      const now = performance.now();
      const gap = lastKeyTimeRef.current ? now - lastKeyTimeRef.current : 0;

      if (ev.key === 'Enter' || ev.key === 'Tab') {
        const candidate = bufferRef.current.trim();
        const isFastBurst = candidate.length >= minLength && gap <= Math.max(maxGapMs * 2, 160);
        clearBuffer();
        if (isFastBurst) {
          ev.preventDefault();
          ev.stopPropagation();
          onScanRef.current(candidate);
        }
        return;
      }

      // Only collect printable single characters
      if (ev.key.length !== 1) return;

      if (gap > maxGapMs) {
        bufferRef.current = ev.key;
      } else {
        bufferRef.current += ev.key;
      }
      lastKeyTimeRef.current = now;

      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        clearBuffer();
      }, 220);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      clearBuffer();
    };
  }, [enabled, minLength, maxGapMs]);
}
