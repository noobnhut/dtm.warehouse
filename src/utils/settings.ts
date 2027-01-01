import { DEFAULT_SETTINGS, type AppSettings } from '../types/models.ts';

const SETTINGS_KEY = 'quetdon_pwa_settings_v1';

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      videoQuality: parsed.videoQuality === 'FHD_1080' ? 'FHD_1080' : 'HD_720',
      orderTemplate: typeof parsed.orderTemplate === 'string' && parsed.orderTemplate.trim()
        ? parsed.orderTemplate
        : DEFAULT_SETTINGS.orderTemplate,
      unboxingTemplate: typeof parsed.unboxingTemplate === 'string' && parsed.unboxingTemplate.trim()
        ? parsed.unboxingTemplate
        : DEFAULT_SETTINGS.unboxingTemplate,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors for settings
  }
}
