/**
 * Portable, versioned configuration import/export for TABFALL.
 *
 * A `.tabfall.json` file captures the full `ProjectSettings` (`layout`,
 * `appearance`, `video`) plus a human- and AI-readable `summary` header so
 * users can reproduce identical renders in the browser or hand the JSON to an
 * AI Agent to generate matching-style videos for new scores.
 */

import {
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  DEFAULT_VIDEO,
  type AppearanceSettings,
  type BackgroundMode,
  type ConnectionStyle,
  type ExportContainer,
  type ExportQuality,
  type HitEffectKind,
  type LaneOrientation,
  type LayoutSettings,
  type NoteColorMode,
  type NoteShape,
  type PerspectiveAxis,
  type ProjectSettings,
  type RenderEngine,
  type SmoothLookahead,
  type SpacingMode,
  type StringOrder,
  type TailMode,
  type VideoSettings,
} from './types';

export const TABFALL_CONFIG_SCHEMA = 'tabfall.config.v1' as const;

export interface TabfallConfigSummary {
  renderEngine: RenderEngine;
  orientation: LaneOrientation;
  spacing: SpacingMode;
  resolution: string;
  fps: number;
  container: ExportContainer;
  backgroundMode: BackgroundMode;
  hitEffect: HitEffectKind;
  noteColorMode: NoteColorMode;
  preset: string;
}

export interface TabfallConfigFile {
  schema: typeof TABFALL_CONFIG_SCHEMA;
  app: 'tabfall';
  exportedAt: string;
  /** Optional human-readable label (e.g. preset or score title). */
  name?: string;
  /** Quick-read summary for humans and AI Agents inspecting the style at a glance. */
  summary: TabfallConfigSummary;
  /** Complete, deterministic settings applied by TABFALL to reproduce identical output. */
  settings: ProjectSettings;
}

export interface ExportConfigOptions {
  /** Optional friendly name stored in the exported file. */
  name?: string;
  /** Keep `video.filename` as-is (default false so reusing on another song keeps the new song's title). */
  includeFilename?: boolean;
  /** Override timestamp for deterministic tests. */
  exportedAt?: string;
}

export interface ParsedTabfallConfig {
  settings: ProjectSettings;
  name?: string;
  warnings: string[];
}

const ORIENTATIONS: readonly LaneOrientation[] = ['vertical', 'horizontal'];
const SPACINGS: readonly SpacingMode[] = ['beat', 'time'];
const LOOKAHEADS: readonly SmoothLookahead[] = ['off', 'conservative', 'normal', 'aggressive'];
const PERSPECTIVE_AXES: readonly PerspectiveAxis[] = ['off', 'vertical', 'horizontal'];
const RENDER_ENGINES: readonly RenderEngine[] = ['canvas2d', 'webgl'];
const BACKGROUND_MODES: readonly BackgroundMode[] = ['gradient', 'black', 'transparent'];
const NOTE_SHAPES: readonly NoteShape[] = ['capsule', 'circle', 'square', 'text', 'diamond'];
const NOTE_COLOR_MODES: readonly NoteColorMode[] = ['uniform', 'voice', 'key'];
const HIT_EFFECTS: readonly HitEffectKind[] = ['phigros', 'smoke', 'spark', 'ripple', 'prism', 'cyber', 'none'];
const TAIL_MODES: readonly TailMode[] = ['off', 'long', 'all'];
const STRING_ORDERS: readonly StringOrder[] = ['high-right', 'high-left'];
const CONNECTION_STYLES: readonly ConnectionStyle[] = ['line', 'ribbon', 'dashed'];
const CONTAINERS: readonly ExportContainer[] = ['mp4', 'webm', 'png-tar'];
const QUALITIES: readonly ExportQuality[] = ['low', 'normal', 'high'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function pickNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function pickString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function pickColorArray(value: unknown, minLen: number, fallback: readonly string[]): string[] {
  if (!Array.isArray(value) || value.length < minLen) return [...fallback];
  const valid = value.every((entry) => typeof entry === 'string' && entry.trim().length > 0);
  return valid ? value.map((entry) => String(entry)) : [...fallback];
}

function cloneDefaultSettings(): ProjectSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as ProjectSettings;
}

/**
 * Normalize and migrate an untrusted partial `ProjectSettings` object into a
 * complete, safe `ProjectSettings` instance. Shared by localStorage loading and
 * JSON config import so both paths behave identically.
 */
export function normalizeProjectSettings(raw: unknown): ProjectSettings {
  if (!isRecord(raw)) return cloneDefaultSettings();

  const rawLayout = isRecord(raw.layout) ? raw.layout : {};
  const rawApp = isRecord(raw.appearance) ? raw.appearance : {};
  const rawVideo = isRecord(raw.video) ? raw.video : {};

  const layout: LayoutSettings = {
    orientation: pickEnum(rawLayout.orientation, ORIENTATIONS, DEFAULT_LAYOUT.orientation),
    spacing: pickEnum(rawLayout.spacing, SPACINGS, DEFAULT_LAYOUT.spacing),
    pxPerBeat: pickNumber(rawLayout.pxPerBeat, DEFAULT_LAYOUT.pxPerBeat, 50, 720),
    pxPerSecond: pickNumber(rawLayout.pxPerSecond, DEFAULT_LAYOUT.pxPerSecond, 80, 2400),
    hitLineRatio: pickNumber(rawLayout.hitLineRatio, DEFAULT_LAYOUT.hitLineRatio, 0.55, 0.94),
    laneWidth: pickNumber(rawLayout.laneWidth, DEFAULT_LAYOUT.laneWidth, 0.4, 2.2),
    laneOffset: pickNumber(rawLayout.laneOffset, DEFAULT_LAYOUT.laneOffset, -0.45, 0.45),
    noteScale: pickNumber(rawLayout.noteScale, DEFAULT_LAYOUT.noteScale, 0.5, 2.0),
    leadInSec: pickNumber(rawLayout.leadInSec, DEFAULT_LAYOUT.leadInSec, 0, 10),
    outroSec: pickNumber(rawLayout.outroSec, DEFAULT_LAYOUT.outroSec, 0, 10),
    perspectiveAxis: pickEnum(rawLayout.perspectiveAxis, PERSPECTIVE_AXES, DEFAULT_LAYOUT.perspectiveAxis),
    perspectiveAngle: pickNumber(rawLayout.perspectiveAngle, DEFAULT_LAYOUT.perspectiveAngle, -60, 60),
    smoothing: pickNumber(rawLayout.smoothing, DEFAULT_LAYOUT.smoothing, 0, 1),
    lookahead: pickEnum(rawLayout.lookahead, LOOKAHEADS, DEFAULT_LAYOUT.lookahead),
  };

  // Legacy migration: old `accent` color mode maps to `uniform`.
  const rawColorMode = rawApp.noteColorMode === 'accent' ? 'uniform' : rawApp.noteColorMode;

  const appearance: AppearanceSettings = {
    preset: pickString(rawApp.preset, DEFAULT_APPEARANCE.preset),
    renderEngine: pickEnum(rawApp.renderEngine, RENDER_ENGINES, DEFAULT_APPEARANCE.renderEngine),
    webglBloom: pickNumber(rawApp.webglBloom, DEFAULT_APPEARANCE.webglBloom, 0, 2),
    webglCameraTilt: pickNumber(rawApp.webglCameraTilt, DEFAULT_APPEARANCE.webglCameraTilt, 0, 1),
    webglChromatic: pickNumber(rawApp.webglChromatic, DEFAULT_APPEARANCE.webglChromatic, 0, 1),
    webglFluid: pickNumber(rawApp.webglFluid, DEFAULT_APPEARANCE.webglFluid, 0, 1.5),
    webglEffectScale: pickNumber(rawApp.webglEffectScale, DEFAULT_APPEARANCE.webglEffectScale, 0.45, 1.65),
    webglParticleDensity: pickNumber(rawApp.webglParticleDensity, DEFAULT_APPEARANCE.webglParticleDensity, 0, 2),
    backgroundMode: pickEnum(rawApp.backgroundMode, BACKGROUND_MODES, DEFAULT_APPEARANCE.backgroundMode),
    backgroundTop: pickString(rawApp.backgroundTop, DEFAULT_APPEARANCE.backgroundTop),
    backgroundBottom: pickString(rawApp.backgroundBottom, DEFAULT_APPEARANCE.backgroundBottom),
    // Background images are session-only data URLs; never persist or import giant blobs.
    backgroundImage: null,
    backgroundImageDim: pickNumber(rawApp.backgroundImageDim, DEFAULT_APPEARANCE.backgroundImageDim, 0, 1),
    backgroundImageBlur: pickNumber(rawApp.backgroundImageBlur, DEFAULT_APPEARANCE.backgroundImageBlur, 0, 40),
    laneGlow: pickNumber(rawApp.laneGlow, DEFAULT_APPEARANCE.laneGlow, 0, 2),
    accent: pickString(rawApp.accent, DEFAULT_APPEARANCE.accent),
    accent2: pickString(rawApp.accent2, DEFAULT_APPEARANCE.accent2),

    stringColor: pickString(rawApp.stringColor, DEFAULT_APPEARANCE.stringColor),
    stringWidth: pickNumber(rawApp.stringWidth, DEFAULT_APPEARANCE.stringWidth, 0.2, 6),
    stringOpacity: pickNumber(rawApp.stringOpacity, DEFAULT_APPEARANCE.stringOpacity, 0, 1),
    showStringLabels: pickBool(rawApp.showStringLabels, DEFAULT_APPEARANCE.showStringLabels),
    showStringNumbers: pickBool(rawApp.showStringNumbers, DEFAULT_APPEARANCE.showStringNumbers),
    stringOrder: pickEnum(rawApp.stringOrder, STRING_ORDERS, DEFAULT_APPEARANCE.stringOrder),

    noteWidth: pickNumber(rawApp.noteWidth, DEFAULT_APPEARANCE.noteWidth, 0.4, 2.5),
    noteHeight: pickNumber(rawApp.noteHeight, DEFAULT_APPEARANCE.noteHeight, 0.4, 2.5),
    noteRadius: pickNumber(rawApp.noteRadius, DEFAULT_APPEARANCE.noteRadius, 0, 0.5),
    noteShape: pickEnum(rawApp.noteShape, NOTE_SHAPES, DEFAULT_APPEARANCE.noteShape),
    noteColorMode: pickEnum(rawColorMode, NOTE_COLOR_MODES, DEFAULT_APPEARANCE.noteColorMode),
    voiceColors: pickColorArray(rawApp.voiceColors, 4, DEFAULT_APPEARANCE.voiceColors),
    keyColors: pickColorArray(rawApp.keyColors, 12, DEFAULT_APPEARANCE.keyColors),
    stringColors: pickColorArray(rawApp.stringColors, 8, DEFAULT_APPEARANCE.stringColors),
    noteTextColor: pickString(rawApp.noteTextColor, DEFAULT_APPEARANCE.noteTextColor),
    noteAutoText: pickBool(rawApp.noteAutoText, DEFAULT_APPEARANCE.noteAutoText),
    noteGlow: pickNumber(rawApp.noteGlow, DEFAULT_APPEARANCE.noteGlow, 0, 2),
    noteBorder: pickNumber(rawApp.noteBorder, DEFAULT_APPEARANCE.noteBorder, 0, 2),
    noteFont: pickString(rawApp.noteFont, DEFAULT_APPEARANCE.noteFont),
    showTechniqueTags: pickBool(rawApp.showTechniqueTags, DEFAULT_APPEARANCE.showTechniqueTags),
    harmonicDiamond: pickBool(rawApp.harmonicDiamond, DEFAULT_APPEARANCE.harmonicDiamond),
    connectLegato: pickBool(rawApp.connectLegato, DEFAULT_APPEARANCE.connectLegato),
    connectSlide: pickBool(rawApp.connectSlide, DEFAULT_APPEARANCE.connectSlide),
    showBendEffects: pickBool(rawApp.showBendEffects, DEFAULT_APPEARANCE.showBendEffects),
    connectionStyle: pickEnum(rawApp.connectionStyle, CONNECTION_STYLES, DEFAULT_APPEARANCE.connectionStyle),
    mergeNearShapes: pickBool(rawApp.mergeNearShapes, DEFAULT_APPEARANCE.mergeNearShapes),
    mergeDistance: pickNumber(rawApp.mergeDistance, DEFAULT_APPEARANCE.mergeDistance, 0.5, 4),
    showChordBridges: pickBool(rawApp.showChordBridges, DEFAULT_APPEARANCE.showChordBridges),
    tailMode: pickEnum(rawApp.tailMode, TAIL_MODES, DEFAULT_APPEARANCE.tailMode),
    tailWidth: pickNumber(rawApp.tailWidth, DEFAULT_APPEARANCE.tailWidth, 0.1, 1.5),
    tailOpacity: pickNumber(rawApp.tailOpacity, DEFAULT_APPEARANCE.tailOpacity, 0, 1),

    showHitLine: pickBool(rawApp.showHitLine, DEFAULT_APPEARANCE.showHitLine),
    hitLineColor: pickString(rawApp.hitLineColor, DEFAULT_APPEARANCE.hitLineColor),
    hitLineWidth: pickNumber(rawApp.hitLineWidth, DEFAULT_APPEARANCE.hitLineWidth, 0.5, 16),
    hitLineGlow: pickNumber(rawApp.hitLineGlow, DEFAULT_APPEARANCE.hitLineGlow, 0, 2),
    hitLineExtension: pickNumber(rawApp.hitLineExtension, DEFAULT_APPEARANCE.hitLineExtension, 0, 2),
    showBeatGuides: pickBool(rawApp.showBeatGuides, DEFAULT_APPEARANCE.showBeatGuides),
    beatGuideOpacity: pickNumber(rawApp.beatGuideOpacity, DEFAULT_APPEARANCE.beatGuideOpacity, 0, 1),

    hitEffect: pickEnum(rawApp.hitEffect, HIT_EFFECTS, DEFAULT_APPEARANCE.hitEffect),
    effectIntensity: pickNumber(rawApp.effectIntensity, DEFAULT_APPEARANCE.effectIntensity, 0, 1.5),
    effectDuration: pickNumber(rawApp.effectDuration, DEFAULT_APPEARANCE.effectDuration, 0.15, 2.5),
    hitFlash: pickNumber(rawApp.hitFlash, DEFAULT_APPEARANCE.hitFlash, 0, 1.5),
    combo: pickBool(rawApp.combo, DEFAULT_APPEARANCE.combo),

    showTitle: pickBool(rawApp.showTitle, DEFAULT_APPEARANCE.showTitle),
    showArtist: pickBool(rawApp.showArtist, DEFAULT_APPEARANCE.showArtist),
    showMeta: pickBool(rawApp.showMeta, DEFAULT_APPEARANCE.showMeta),
    showProgress: pickBool(rawApp.showProgress, DEFAULT_APPEARANCE.showProgress),
    showWatermark: pickBool(rawApp.showWatermark, DEFAULT_APPEARANCE.showWatermark),
    watermark: pickString(rawApp.watermark, DEFAULT_APPEARANCE.watermark),
    titleFont: pickString(rawApp.titleFont, DEFAULT_APPEARANCE.titleFont),
    titleSize: pickNumber(rawApp.titleSize, DEFAULT_APPEARANCE.titleSize, 0.5, 2.5),
    readyScale: pickNumber(rawApp.readyScale, DEFAULT_APPEARANCE.readyScale, 0.6, 3),
    comboScale: pickNumber(rawApp.comboScale, DEFAULT_APPEARANCE.comboScale, 0.6, 3),
  };

  const rawWidth = pickNumber(rawVideo.width, DEFAULT_VIDEO.width, 320, 4096);
  const rawHeight = pickNumber(rawVideo.height, DEFAULT_VIDEO.height, 320, 4096);
  const video: VideoSettings = {
    width: Math.min(4096, Math.max(320, Math.round(rawWidth / 2) * 2)),
    height: Math.min(4096, Math.max(320, Math.round(rawHeight / 2) * 2)),
    fps: Math.round(pickNumber(rawVideo.fps, DEFAULT_VIDEO.fps, 24, 120)),
    container: pickEnum(rawVideo.container, CONTAINERS, DEFAULT_VIDEO.container),
    quality: pickEnum(rawVideo.quality, QUALITIES, DEFAULT_VIDEO.quality),
    includeAudio: pickBool(rawVideo.includeAudio, DEFAULT_VIDEO.includeAudio),
    filename: pickString(rawVideo.filename, DEFAULT_VIDEO.filename),
  };

  return { layout, appearance, video };
}

/** Build a portable, self-describing `TabfallConfigFile` from current settings. */
export function buildTabfallConfig(
  settings: ProjectSettings,
  options: ExportConfigOptions = {},
): TabfallConfigFile {
  const clean = normalizeProjectSettings(settings);
  if (!options.includeFilename) {
    clean.video.filename = '';
  }
  const trimmedName = options.name?.trim();
  const out: TabfallConfigFile = {
    schema: TABFALL_CONFIG_SCHEMA,
    app: 'tabfall',
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    ...(trimmedName ? { name: trimmedName } : {}),
    summary: {
      renderEngine: clean.appearance.renderEngine,
      orientation: clean.layout.orientation,
      spacing: clean.layout.spacing,
      resolution: `${clean.video.width}x${clean.video.height}`,
      fps: clean.video.fps,
      container: clean.video.container,
      backgroundMode: clean.appearance.backgroundMode,
      hitEffect: clean.appearance.hitEffect,
      noteColorMode: clean.appearance.noteColorMode,
      preset: clean.appearance.preset,
    },
    settings: clean,
  };
  return out;
}

/** Serialize settings into a pretty-printed `.tabfall.json` string. */
export function serializeTabfallConfig(
  settings: ProjectSettings,
  options: ExportConfigOptions = {},
): string {
  return `${JSON.stringify(buildTabfallConfig(settings, options), null, 2)}\n`;
}

/**
 * Parse a `.tabfall.json` file (or raw `ProjectSettings` JSON) into a validated
 * `ProjectSettings` object. Throws a descriptive Chinese error on invalid input.
 */
export function parseTabfallConfig(rawText: string): ParsedTabfallConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('配置文件不是有效的 JSON 格式');
  }
  if (!isRecord(parsed)) {
    throw new Error('配置文件根节点必须是 JSON 对象');
  }

  const warnings: string[] = [];
  if (typeof parsed.schema === 'string' && parsed.schema !== TABFALL_CONFIG_SCHEMA) {
    if (parsed.schema.startsWith('tabfall.cuesheet')) {
      throw new Error('这是时间轴文件（cuesheet.json），不是样式配置文件（.tabfall.json）');
    }
    warnings.push(`配置版本为 ${parsed.schema}，已按 ${TABFALL_CONFIG_SCHEMA} 兼容加载`);
  }

  const settingsCandidate = isRecord(parsed.settings) ? parsed.settings : parsed;
  const hasAnySection =
    isRecord(settingsCandidate.layout)
    || isRecord(settingsCandidate.appearance)
    || isRecord(settingsCandidate.video);

  if (!hasAnySection) {
    throw new Error('JSON 中未找到 layout、appearance 或 video 配置字段');
  }

  if (isRecord(settingsCandidate.appearance) && typeof settingsCandidate.appearance.backgroundImage === 'string' && settingsCandidate.appearance.backgroundImage.length > 0) {
    warnings.push('背景图片不随配置文件保存，如需自定义背景图请单独上传');
  }

  const settings = normalizeProjectSettings(settingsCandidate);
  const name = typeof parsed.name === 'string' && parsed.name.trim().length > 0
    ? parsed.name.trim()
    : undefined;

  return { settings, name, warnings };
}
