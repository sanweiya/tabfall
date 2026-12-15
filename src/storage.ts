import {
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  DEFAULT_VIDEO,
  RESOLUTIONS,
  type AppearanceSettings,
  type LaneNote,
  type ProjectSettings,
} from '../core/types';

const STORAGE_KEY = 'tabfall.settings.v1';
/** UI-only preferences that must not travel through the project settings. */
const UI_KEY = 'tabfall.ui.v1';

interface UiState {
  /** The score card in the sidebar collapsed to a single summary row. */
  scoreCardCollapsed?: boolean;
  /** The inspector sidebar collapsed for full-width theater preview. */
  sidebarCollapsed?: boolean;
}

function loadUiState(): UiState {
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as UiState;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveUiState(patch: UiState): void {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ ...loadUiState(), ...patch }));
  } catch {
    // Quota or privacy mode: layout preferences are a convenience, never a blocker.
  }
}

export function loadScoreCardCollapsed(): boolean {
  return loadUiState().scoreCardCollapsed === true;
}

export function saveScoreCardCollapsed(collapsed: boolean): void {
  saveUiState({ scoreCardCollapsed: collapsed });
}

export function loadSidebarCollapsed(): boolean {
  return loadUiState().sidebarCollapsed === true;
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  saveUiState({ sidebarCollapsed: collapsed });
}

export function defaultSettings(): ProjectSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as ProjectSettings;
}

export function loadSettings(): ProjectSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSettings();
    const parsed = JSON.parse(raw) as Partial<ProjectSettings>;
    const rawMode = String((parsed.appearance as any)?.noteColorMode ?? '');
    const migratedColorMode = rawMode === 'uniform' || rawMode === 'voice' || rawMode === 'key'
      ? rawMode
      : (rawMode === 'accent' ? 'uniform' : DEFAULT_APPEARANCE.noteColorMode);
    const rawBg = String((parsed.appearance as any)?.backgroundMode ?? '');
    const migratedBg = rawBg === 'gradient' || rawBg === 'black' || rawBg === 'transparent'
      ? rawBg
      : DEFAULT_APPEARANCE.backgroundMode;
    const rawEngine = String((parsed.appearance as any)?.renderEngine ?? '');
    const migratedEngine = rawEngine === 'webgl' || rawEngine === 'canvas2d'
      ? rawEngine
      : DEFAULT_APPEARANCE.renderEngine;
    const appearance: AppearanceSettings = {
      ...JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)),
      ...(parsed.appearance ?? {}),
      noteColorMode: migratedColorMode,
      backgroundMode: migratedBg,
      renderEngine: migratedEngine,
      // Data URLs are intentionally session-only: a large background photo
      // would blow through the localStorage quota and break saving.
      backgroundImage: null,
    };
    if (!Array.isArray(appearance.voiceColors) || appearance.voiceColors.length < 4) {
      appearance.voiceColors = [...DEFAULT_APPEARANCE.voiceColors];
    }
    if (!Array.isArray(appearance.keyColors) || appearance.keyColors.length < 12) {
      appearance.keyColors = [...DEFAULT_APPEARANCE.keyColors];
    }
    if (!Array.isArray(appearance.stringColors) || appearance.stringColors.length < 8) {
      appearance.stringColors = [...DEFAULT_APPEARANCE.stringColors];
    }
    const layout = {
      ...DEFAULT_LAYOUT,
      ...(parsed.layout ?? {}),
      orientation: parsed.layout?.orientation === 'horizontal' ? 'horizontal' as const : 'vertical' as const,
    };
    const rawContainer = String((parsed.video as any)?.container ?? '');
    const migratedContainer = rawContainer === 'mp4' || rawContainer === 'webm' || rawContainer === 'png-tar'
      ? rawContainer
      : DEFAULT_VIDEO.container;
    return {
      layout,
      appearance,
      video: { ...DEFAULT_VIDEO, ...(parsed.video ?? {}), container: migratedContainer },
    };
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: ProjectSettings): void {
  try {
    const copy: ProjectSettings = {
      ...settings,
      appearance: { ...settings.appearance, backgroundImage: null },
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
  } catch {
    // Quota or privacy mode: settings are a convenience, never a blocker.
  }
}

export function formatClock(ms: number): string {
  if (!Number.isFinite(ms)) ms = 0;
  if (ms < 0) return `预备 ${Math.max(0.1, (-ms / 1000)).toFixed(1)}s`;
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const tenths = Math.floor((ms % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function resolutionId(width: number, height: number): string {
  const found = RESOLUTIONS.find((entry) => entry.width === width && entry.height === height);
  return found?.id ?? 'custom';
}

export function formatResolution(width: number, height: number): string {
  return `${width}×${height}`;
}

export function estimateExportBytes(settings: ProjectSettings, totalDurationMs: number): number {
  const { width, height, fps, quality, container } = settings.video;
  const seconds = Math.max(0, totalDurationMs) / 1000;
  if (container === 'png-tar') {
    const frames = Math.max(1, Math.ceil(seconds * fps));
    const approxBytesPerPng = Math.round(width * height * 0.14);
    return frames * approxBytesPerPng;
  }
  const factor = quality === 'low' ? 0.45 : quality === 'high' ? 1.7 : 1;
  const bitrate = Math.min(30_000_000, Math.max(2_000_000, width * height * (fps >= 50 ? 8 : 4.5))) * factor;
  const audioBytesPerSec = settings.video.includeAudio ? 160_000 / 8 : 0;
  return Math.round((bitrate / 8 + audioBytesPerSec) * seconds);
}

/** Bucket note counts along the song timeline into normalized 0..1 bars for the scrubber. */
export function buildNoteDensity(notes: LaneNote[], durationMs: number, buckets = 84): number[] {
  if (!notes.length || !(durationMs > 0) || buckets < 1) return [];
  const counts = new Array<number>(buckets).fill(0);
  let peak = 0;
  for (const note of notes) {
    const ratio = Math.min(0.9999, Math.max(0, note.timeMs / durationMs));
    const idx = Math.floor(ratio * buckets);
    counts[idx] += 1;
    if (counts[idx] > peak) peak = counts[idx];
  }
  if (peak <= 0) return counts;
  return counts.map((c) => Math.pow(c / peak, 0.72));
}
