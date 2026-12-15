/**
 * The vertical rhythm-game lane renderer. alphaTab's notation SVG is never
 * painted here: the lane is drawn from the played-order note projection, which
 * is what makes the scroll time-linear, the digits upright and the note length
 * proportional to the written duration.
 */
import type {
  AppearanceSettings,
  BendPoint,
  LaneNote,
  LaneOrientation,
  LoadedScore,
  NoteShape,
  ProjectSettings,
  TrackScore,
} from '../types';
import { TICKS_PER_QUARTER, tempoAtTick, tickAtTime, timeAtTick } from '../timeline';
import type { HitEffects } from './effects';

export interface LaneGeometry {
  orientation: LaneOrientation;
  width: number;
  height: number;
  unit: number;
  stringCount: number;
  cx: number;
  cy: number;
  gap: number;
  span: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  stringXs: number[];
  stringYs: number[];
  hitX: number;
  hitY: number;
  noteW: number;
  noteH: number;
  fontSize: number;
  pxPerTick: number;
  pxPerMs: number;
  hudPad: number;
  titleSize: number;
  metaSize: number;
}

export interface LaneFrame {
  /** Raw score clock in ms; negative during the pre-roll. */
  clockMs: number;
  /** Optional clock driving hit effects & hit flash (defaults to clockMs). */
  effectClockMs?: number;
  visualTick: number;
  visualMs: number;
  scoreDurationMs: number;
  leadInMs: number;
  combo: number;
  playing: boolean;
}

export interface LaneAssets {
  backgroundImage: HTMLImageElement | null;
}

interface VisibleNote {
  note: LaneNote;
  x: number;
  y: number;
  endX: number;
  endY: number;
  hit: boolean;
}

const NOTE_COLORS: Record<string, string> = {
  bend: '#ffb454',
  harmonic: '#ff6ad5',
  palmMute: '#8fa3b8',
  letRing: '#7cf7b0',
  legato: '#ffd166',
  slide: '#ff8f5e',
  vibrato: '#c4b5fd',
  tap: '#a78bfa',
  trill: '#fca5a5',
  tremolo: '#fca5a5',
  dead: '#9aa4b2',
};

const TECHNIQUE_LABEL: Record<string, string> = {
  bend: 'b',
  harmonic: '◇',
  palmMute: 'PM',
  letRing: '○',
  legato: 'H',
  slide: '↗',
  vibrato: '~',
  dead: 'X',
  staccato: '·',
  ghost: '( )',
  tap: 'T',
  trill: 'tr',
  tremolo: '≡',
  accent: '>',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Memoized per-track scan bounds: the longest note tail and the longest link. */
interface ScanBounds {
  noteSpanTicks: number;
  noteSpanMs: number;
  linkSpanTicks: number;
  linkSpanMs: number;
}

const scanBoundsCache = new WeakMap<LaneNote[], ScanBounds>();

function scanBounds(notes: LaneNote[]): ScanBounds {
  const cached = scanBoundsCache.get(notes);
  if (cached) return cached;
  let noteSpanTicks = 0;
  let noteSpanMs = 0;
  let linkSpanTicks = 0;
  let linkSpanMs = 0;
  for (const note of notes) {
    if (note.endTick - note.tick > noteSpanTicks) noteSpanTicks = note.endTick - note.tick;
    if (note.endTimeMs - note.timeMs > noteSpanMs) noteSpanMs = note.endTimeMs - note.timeMs;
    const link = note.link;
    if (link) {
      const spanTicks = Math.max(0, link.targetTick - note.tick);
      const spanMs = Math.max(0, link.targetTimeMs - note.timeMs);
      if (spanTicks > linkSpanTicks) linkSpanTicks = spanTicks;
      if (spanMs > linkSpanMs) linkSpanMs = spanMs;
    }
  }
  const value = { noteSpanTicks, noteSpanMs, linkSpanTicks, linkSpanMs };
  scanBoundsCache.set(notes, value);
  return value;
}

/**
 * Binary search over the played-order notes. They are sorted by tick and
 * `timeAtTick` is monotone, so the same search works on ticks (beat spacing)
 * and on milliseconds (time spacing). `upper` picks the first index after the
 * last matching note, which bounds a window from both sides.
 */
function searchNotes(notes: LaneNote[], key: 'tick' | 'timeMs', value: number, upper: boolean): number {
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const item = notes[mid][key];
    if (upper ? item <= value : item < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function computeGeometry(
  width: number,
  height: number,
  track: TrackScore,
  settings: ProjectSettings,
): LaneGeometry {
  const layout = settings.layout;
  const orientation: LaneOrientation = layout.orientation === 'horizontal' ? 'horizontal' : 'vertical';
  const horizontal = orientation === 'horizontal';
  const stringCount = Math.max(1, track.info.stringCount || 6);
  const unit = clamp(Math.min(width, height) / 1080, 0.2, 4.0);
  const portrait = height > width * 1.04;
  const baseGap = horizontal
    ? (portrait ? 84 : 96) * unit
    : (portrait ? 139 : 119) * unit;
  const maxGap = horizontal
    ? (height * 0.66) / Math.max(1, stringCount - 1)
    : width * 0.19;
  const gap = clamp(baseGap * layout.laneWidth, 18 * unit, Math.max(20 * unit, maxGap));
  const span = gap * (stringCount - 1);

  const cx = horizontal ? width * 0.5 : width * (0.5 + layout.laneOffset);
  const cy = horizontal ? height * (0.53 + layout.laneOffset * 0.7) : height * 0.5;
  const left = horizontal ? 0 : cx - span / 2;
  const right = horizontal ? width : cx + span / 2;
  const top = horizontal ? cy - span / 2 : 0;
  const bottom = horizontal ? cy + span / 2 : height;

  const hitRatio = clamp(layout.hitLineRatio, 0.35, 0.96);
  const hitY = horizontal ? cy : height * hitRatio;
  // In horizontal mode `hitLineRatio` keeps the same meaning: 0.80 = 80% lookahead
  // space on the right, so the stationary vertical judgement line sits at 20% from left.
  const hitX = horizontal ? width * clamp(1 - hitRatio, 0.08, 0.55) : cx;

  const noteScale = clamp(layout.noteScale, 0.5, 1.6);
  const noteH = clamp(gap * (horizontal ? 0.56 : 0.48) * noteScale * settings.appearance.noteHeight, 10, gap * 0.9);
  const noteW = clamp(gap * (horizontal ? 0.68 : 0.66) * noteScale * settings.appearance.noteWidth, noteH * 0.9, gap * 0.96);

  const stringXs: number[] = [];
  const stringYs: number[] = [];
  for (let s = 1; s <= stringCount; s += 1) {
    // alphaTab numbers strings from the lowest (1) to the highest (N):
    // - Vertical "high-right": low E on left, high E on right.
    // - Horizontal traditional tab: high E on top, low E on bottom ("high-right" = standard).
    if (horizontal) {
      stringXs.push(hitX);
      stringYs.push(settings.appearance.stringOrder === 'high-right'
        ? bottom - (s - 1) * gap
        : top + (s - 1) * gap);
    } else {
      stringXs.push(settings.appearance.stringOrder === 'high-right'
        ? left + (s - 1) * gap
        : right - (s - 1) * gap);
      stringYs.push(hitY);
    }
  }
  return {
    orientation,
    width,
    height,
    unit,
    stringCount,
    cx,
    cy,
    gap,
    span,
    left,
    right,
    top,
    bottom,
    stringXs,
    stringYs,
    hitX,
    hitY,
    noteW,
    noteH,
    fontSize: noteH * 0.6,
    pxPerTick: clamp(layout.pxPerBeat, 30, 1200) * unit / TICKS_PER_QUARTER,
    pxPerMs: clamp(layout.pxPerSecond, 30, 3000) * unit / 1000,
    hudPad: 28 * unit,
    titleSize: 42 * unit * clamp(settings.appearance.titleSize, 0.6, 2),
    metaSize: 14.5 * unit,
  };
}

/** Shared receptor hit coordinate for a 1-based alphaTab string index. */
export function noteHitPoint(geometry: LaneGeometry, stringNumber: number): { x: number; y: number } {
  const col = clamp(stringNumber - 1, 0, Math.max(0, geometry.stringCount - 1));
  if (geometry.orientation === 'horizontal') {
    return { x: geometry.hitX, y: geometry.stringYs[col] ?? geometry.cy };
  }
  return { x: geometry.stringXs[col] ?? geometry.cx, y: geometry.hitY };
}

function isLightBackground(appearance: AppearanceSettings): boolean {
  // Pure black and transparent overlays always use the dark/luminous theme.
  return appearance.backgroundMode === 'gradient' && luminance(appearance.backgroundTop) > 0.55;
}

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((part) => part + part).join('') : value;
  const parsed = full.length === 6 ? Number.parseInt(full, 16) : Number.NaN;
  if (!Number.isFinite(parsed)) return `rgba(62, 232, 255, ${clamp01(alpha)})`;
  return `rgba(${(parsed >> 16) & 255}, ${(parsed >> 8) & 255}, ${parsed & 255}, ${clamp01(alpha)})`;
}

function mix(hex: string, target: string, amount: number): string {
  const parse = (value: string) => {
    const raw = value.replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((part) => part + part).join('') : raw;
    const n = Number.parseInt(full, 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255];
  };
  const a = parse(hex);
  const b = parse(target);
  const t = clamp01(amount);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)}, ${Math.round(a[1] + (b[1] - a[1]) * t)}, ${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

function mixHex(hex: string, target: string, amount: number): string {
  const parse = (value: string) => {
    const raw = value.replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((part) => part + part).join('') : raw;
    const n = Number.parseInt(full, 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [62, 232, 255];
  };
  const a = parse(hex);
  const b = parse(target);
  const t = clamp01(amount);
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function luminance(hex: string): number {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((part) => part + part).join('') : raw;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return 0;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function tuningName(value: number): string {
  if (!Number.isFinite(value)) return '';
  const pitch = ((Math.round(value) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(value) / 12) - 1;
  return `${PITCH_NAMES[pitch]}${octave}`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function diamondPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - h / 2);
  ctx.lineTo(cx + w / 2, cy);
  ctx.lineTo(cx, cy + h / 2);
  ctx.lineTo(cx - w / 2, cy);
  ctx.closePath();
}

function fontStack(value: string, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

const glowSprites = new Map<string, HTMLCanvasElement>();
function noteGlow(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = glowSprites.get(color);
  if (cached) return cached;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, color);
  g.addColorStop(0.22, color);
  g.addColorStop(0.6, rgba(color, 0.25));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  glowSprites.set(color, canvas);
  return canvas;
}

/** Harmonic notes force a diamond head unless the user disabled the override. */
export function resolvedNoteShape(note: LaneNote, appearance: AppearanceSettings): NoteShape {
  return note.tags.includes('harmonic') && appearance.harmonicDiamond ? 'diamond' : appearance.noteShape;
}

const KEY_TONIC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Map alphaTab (keySignature -7..+7, keySignatureType 0=Major/1=Minor) to tonic pitch class 0..11. */
export function keyTonicIndex(keySignature: number, keySignatureType: number): number {
  const ks = Number.isFinite(keySignature) ? Math.round(keySignature) : 0;
  const offset = keySignatureType === 1 ? 9 : 0;
  return (((ks * 7 + offset) % 12) + 12) % 12;
}

/** Human-readable key signature label (e.g. "C", "D", "Am", "F#m"). */
export function keySignatureLabel(keySignature: number, keySignatureType: number): string {
  const tonic = KEY_TONIC_NAMES[keyTonicIndex(keySignature, keySignatureType)] ?? 'C';
  return keySignatureType === 1 ? `${tonic}m` : tonic;
}

export function laneNoteColor(note: LaneNote, appearance: AppearanceSettings): string {
  if (appearance.noteColorMode === 'uniform') return appearance.accent;
  if (appearance.noteColorMode === 'key') {
    const palette = appearance.keyColors;
    if (!palette?.length) return appearance.accent;
    const tonic = keyTonicIndex(note.keySignature ?? 0, note.keySignatureType ?? 0);
    const base = palette[tonic % palette.length] || appearance.accent;
    // Differentiate parallel minor keys subtly while keeping the hex format valid.
    return note.keySignatureType === 1 ? mixHex(base, '#6d4aff', 0.24) : base;
  }
  // 'voice': distinguish upper/melody voice vs lower/bass voice from GP voicing.
  const voicePalette = appearance.voiceColors;
  if (!voicePalette?.length) return appearance.accent;
  const voiceIndex = Math.max(0, Number(note.voiceIndex) || 0);
  return voicePalette[voiceIndex % voicePalette.length] || appearance.accent;
}

export function mapY(note: LaneNote, settings: ProjectSettings, frame: LaneFrame, geometry: LaneGeometry): { headY: number; endY: number } {
  if (settings.layout.spacing === 'time') {
    return {
      headY: geometry.hitY - (note.timeMs - frame.visualMs) * geometry.pxPerMs,
      endY: geometry.hitY - (note.endTimeMs - frame.visualMs) * geometry.pxPerMs,
    };
  }
  return {
    headY: geometry.hitY - (note.tick - frame.visualTick) * geometry.pxPerTick,
    endY: geometry.hitY - (note.endTick - frame.visualTick) * geometry.pxPerTick,
  };
}

/** Orientation-aware projection for both vertical (top->bottom) and horizontal (right->left) lanes. */
export function mapNotePos(
  note: LaneNote,
  settings: ProjectSettings,
  frame: LaneFrame,
  geometry: LaneGeometry,
): { x: number; y: number; endX: number; endY: number } {
  const col = clamp(note.string - 1, 0, Math.max(0, geometry.stringCount - 1));
  const timeMode = settings.layout.spacing === 'time';
  const delta = timeMode ? (note.timeMs - frame.visualMs) * geometry.pxPerMs : (note.tick - frame.visualTick) * geometry.pxPerTick;
  const endDelta = timeMode ? (note.endTimeMs - frame.visualMs) * geometry.pxPerMs : (note.endTick - frame.visualTick) * geometry.pxPerTick;
  if (geometry.orientation === 'horizontal') {
    const y = geometry.stringYs[col] ?? geometry.cy;
    return { x: geometry.hitX + delta, y, endX: geometry.hitX + endDelta, endY: y };
  }
  const x = geometry.stringXs[col] ?? geometry.cx;
  return { x, y: geometry.hitY - delta, endX: x, endY: geometry.hitY - endDelta };
}

/** One cached blurred backdrop per (image, frame size, blur) — see drawBackground. */
const backgroundBlurCache = new WeakMap<HTMLImageElement, { key: string; canvas: HTMLCanvasElement }>();

function blurredBackground(
  image: HTMLImageElement,
  width: number,
  height: number,
  blur: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${width}x${height}@${blur.toFixed(1)}`;
  const cached = backgroundBlurCache.get(image);
  if (cached && cached.key === key) return cached.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  ctx.filter = `blur(${blur.toFixed(1)}px)`;
  ctx.drawImage(
    image,
    (width - image.naturalWidth * scale) / 2,
    (height - image.naturalHeight * scale) / 2,
    image.naturalWidth * scale,
    image.naturalHeight * scale,
  );
  backgroundBlurCache.set(image, { key, canvas });
  return canvas;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  assets: LaneAssets,
): void {
  const { width, height } = geometry;
  if (appearance.backgroundMode === 'transparent') {
    // True RGBA alpha = 0 backdrop for direct NLE compositing.
    ctx.clearRect(0, 0, width, height);
    return;
  }
  if (appearance.backgroundMode === 'black') {
    // Exactly #000: no gradient, image or vignette, so the frame can be
    // composited over another video with additive / screen blending.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    return;
  }
  const light = isLightBackground(appearance);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, appearance.backgroundTop);
  gradient.addColorStop(0.55, mix(appearance.backgroundTop, appearance.backgroundBottom, 0.52));
  gradient.addColorStop(1, appearance.backgroundBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  if (assets.backgroundImage) {
    const image = assets.backgroundImage;
    const blur = Math.max(0, appearance.backgroundImageBlur) * geometry.unit;
    // Blurring a full frame is by far the most expensive per-frame operation
    // when a photo is set, and the result never changes: render it once into an
    // offscreen canvas and blit that instead.
    const blurred = blur > 0.3 ? blurredBackground(image, width, height, blur) : null;
    if (blurred) {
      ctx.drawImage(blurred, 0, 0);
    } else {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.save();
      if (blur > 0.3) ctx.filter = `blur(${blur.toFixed(1)}px)`;
      ctx.globalAlpha = 1;
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.restore();
    }
    const dim = clamp01(appearance.backgroundImageDim);
    if (dim > 0) {
      ctx.fillStyle = rgba(appearance.backgroundTop, dim * 0.92);
      ctx.fillRect(0, 0, width, height);
    }
  }

  // Vignette keeps the lane readable and gives the frame depth.
  const vignette = ctx.createRadialGradient(
    width / 2, geometry.hitY * 0.72, Math.min(width, height) * 0.14,
    width / 2, geometry.hitY * 0.72, Math.max(width, height) * 0.74,
  );
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, light ? 'rgba(60,44,24,0.16)' : 'rgba(0,0,0,0.44)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Lane glow for pure-black frames: an ellipse whose radius stops exactly at the
 * frame borders, so the glow reaches alpha 0 before any edge. Compositing the
 * clip over another video then shows no hard seam at the frame boundary.
 */
function drawEdgeSafeLaneGlow(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
): void {
  const { left, right, top, bottom, hitX, hitY, width, height, orientation } = geometry;
  const cx = orientation === 'horizontal' ? hitX : (left + right) / 2;
  const cy = orientation === 'horizontal' ? (top + bottom) / 2 : hitY;
  const rx = Math.max(1, Math.min(cx, width - cx));
  const ry = Math.max(1, Math.min(cy, height - cy));
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, rgba(appearance.accent, 0.3 * appearance.laneGlow));
  glow.addColorStop(0.55, rgba(appearance.accent2, 0.08 * appearance.laneGlow));
  glow.addColorStop(1, rgba(appearance.accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * Fade every non-HUD layer to black at the frame border. Together with the pure
 * black background this guarantees the exported clip has exactly zero at its
 * edges (no hard cut of a glow when it is composited over another video).
 */
function drawFrameEdgeFade(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  // At least two 16px codec blocks, so the border blocks stay dark after encoding.
  const fade = Math.max(32, Math.min(width, height) * 0.055);
  const edges: Array<[number, number, number, number]> = [
    [0, 0, 0, fade],
    [0, height, 0, height - fade],
    [0, 0, fade, 0],
    [width, 0, width - fade, 0],
  ];
  for (const [x0, y0, x1, y1] of edges) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    if (y0 === y1) {
      ctx.fillRect(x0 === 0 ? 0 : width - fade, 0, fade, height);
    } else {
      ctx.fillRect(0, y0 === 0 ? 0 : height - fade, width, fade);
    }
  }
  // Gradients are sampled at pixel centres, so the outermost row keeps a
  // fraction of a percent of the content. A solid safety border makes the
  // encoded frame exactly 0 at the border.
  ctx.fillStyle = '#000000';
  const border = 2;
  ctx.fillRect(0, 0, width, border);
  ctx.fillRect(0, height - border, width, border);
  ctx.fillRect(0, 0, border, height);
  ctx.fillRect(width - border, 0, border, height);
}

function drawLaneGlow(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  perspective = false,
): void {
  const { left, right, top, bottom, gap, height, hitX, hitY, width, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  if (appearance.backgroundMode === 'black') {
    drawEdgeSafeLaneGlow(ctx, geometry, appearance);
    return;
  }

  if (perspective) {
    drawEdgeSafeLaneGlow(ctx, geometry, appearance);
  } else {
    const glowX = horizontal ? hitX : (left + right) / 2;
    const glowY = horizontal ? (top + bottom) / 2 : hitY;
    const glow = ctx.createRadialGradient(
      glowX, glowY, 0,
      glowX, glowY, Math.max(gap * 7.2, Math.max(width, height) * 0.34),
    );
    glow.addColorStop(0, rgba(appearance.accent, 0.32 * appearance.laneGlow));
    glow.addColorStop(0.52, rgba(appearance.accent2, 0.09 * appearance.laneGlow));
    glow.addColorStop(1, rgba(appearance.accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }
}

interface StringApproach {
  proximity: number;
  color: string;
}

interface ActiveStringBend {
  note: LaneNote;
  /** Signed pixel deflection at the judgement line (including subtle tension shimmer). */
  offsetPx: number;
  /** Unshimmered pixel deflection aligned with the bend ribbon crossing. */
  anchorOffsetPx: number;
  /** Live bend amount in quarter-tones (can briefly oscillate around 0 during spring-back). */
  liveValue: number;
  /** Peak bend amount of this note in quarter-tones. */
  maxValue: number;
  /** 0..1 normalized tension strength for glow and sparks. */
  tension: number;
  /** True while sounding; false during elastic release spring-back. */
  active: boolean;
  color: string;
}

const BEND_RELEASE_MS = 240;

/**
 * Sample a normalized guitar bend pitch curve at progress u in [0, 1].
 * Rising and falling segments use a smoothstep blend so the pitch sweeps
 * organically like a finger pushing a guitar string without overshooting.
 */
export function sampleBendValue(points: BendPoint[], u: number): number {
  if (!points.length) return 0;
  if (points.length === 1) return points[0].value;
  const t = clamp01(u);
  if (t <= points[0].t) return points[0].value;
  const last = points[points.length - 1];
  if (t >= last.t) return last.value;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (t <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-6) return b.value;
      const local = clamp01((t - a.t) / span);
      if (Math.abs(b.value - a.value) < 1e-4) return a.value;
      const smooth = local * local * (3 - 2 * local);
      const eased = local * 0.25 + smooth * 0.75;
      return a.value + (b.value - a.value) * eased;
    }
  }
  return last.value;
}

/** Format a bend height (in quarter-tones) as standard guitar tab notation. */
export function formatBendLabel(quarterTones: number): string {
  const q = Math.round(Math.max(0, quarterTones));
  if (q <= 0) return '';
  if (q === 1) return '¼';
  if (q === 2) return '½';
  if (q === 3) return '¾';
  if (q === 4) return 'Full';
  const whole = Math.floor(q / 4);
  const rem = q % 4;
  if (rem === 0) return String(whole);
  const frac = rem === 1 ? '¼' : rem === 2 ? '½' : '¾';
  return `${whole}${frac}`;
}

function bendDirection(geometry: LaneGeometry, appearance: AppearanceSettings): number {
  // Horizontal tab always bends upward (-Y = higher pitch); vertical lanes bend toward higher-pitch strings.
  if (geometry.orientation === 'horizontal') return -1;
  return appearance.stringOrder === 'high-left' ? -1 : 1;
}

/** Signed perpendicular pixel deflection for a bend value in quarter-tones. */
export function bendDeflectionPx(
  quarterTones: number,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
): number {
  const absVal = Math.abs(quarterTones);
  if (absVal <= 0.005) return 0;
  const sign = quarterTones < 0 ? -1 : 1;
  const steps = absVal / 4;
  const mag = geometry.gap * Math.min(1.18, 0.68 * Math.pow(steps, 0.74));
  return sign * bendDirection(geometry, appearance) * mag;
}

function collectActiveBends(
  notes: LaneNote[],
  bounds: ScanBounds,
  settings: ProjectSettings,
  appearance: AppearanceSettings,
  frame: LaneFrame,
  geometry: LaneGeometry,
): Array<ActiveStringBend | null> {
  const result: Array<ActiveStringBend | null> = new Array(geometry.stringCount).fill(null);
  if (!appearance.showBendEffects || notes.length === 0) return result;
  const horizontal = geometry.orientation === 'horizontal';
  const from = searchNotes(notes, 'timeMs', frame.clockMs - bounds.noteSpanMs - BEND_RELEASE_MS - 20, false);
  const to = searchNotes(notes, 'timeMs', frame.clockMs + 15, true);

  for (let i = from; i < to; i += 1) {
    const note = notes[i];
    const pts = note.bendPoints;
    if (!pts || pts.length < 2) continue;
    const col = clamp(note.string - 1, 0, geometry.stringCount - 1);
    const maxValue = pts.reduce((acc, p) => Math.max(acc, p.value), 0);
    if (maxValue <= 0.05) continue;

    if (frame.clockMs >= note.timeMs - 1 && frame.clockMs <= note.endTimeMs + 12) {
      // Align live bend progress with the exact ribbon intersection at the judgement line.
      const pos = mapNotePos(note, settings, frame, geometry);
      let u: number;
      if (horizontal) {
        const span = pos.endX - pos.x;
        u = span > 1 && pos.x <= geometry.hitX && pos.endX >= geometry.hitX
          ? clamp01((geometry.hitX - pos.x) / span)
          : (note.durationMs > 1 ? clamp01((frame.clockMs - note.timeMs) / note.durationMs) : 1);
      } else {
        const span = pos.y - pos.endY;
        u = span > 1 && pos.y >= geometry.hitY && pos.endY <= geometry.hitY
          ? clamp01((pos.y - geometry.hitY) / span)
          : (note.durationMs > 1 ? clamp01((frame.clockMs - note.timeMs) / note.durationMs) : 1);
      }
      const liveValue = sampleBendValue(pts, u);
      const tension = clamp01(liveValue / 4.5);
      const anchorOffsetPx = bendDeflectionPx(liveValue, geometry, appearance);
      const shimmer = liveValue > 0.25
        ? Math.sin(frame.clockMs * 0.062 + col * 1.9 + note.id * 0.7) * clamp01(liveValue / 4) * geometry.unit * 1.9
        : 0;
      result[col] = {
        note,
        offsetPx: anchorOffsetPx + shimmer,
        anchorOffsetPx,
        liveValue,
        maxValue,
        tension,
        active: true,
        color: laneNoteColor(note, appearance),
      };
    } else if (frame.clockMs > note.endTimeMs + 12 && frame.clockMs <= note.endTimeMs + BEND_RELEASE_MS) {
      if (result[col]?.active) continue;
      const endVal = pts[pts.length - 1]?.value ?? 0;
      if (endVal <= 0.2) continue;
      const dt = clamp01((frame.clockMs - note.endTimeMs) / BEND_RELEASE_MS);
      const decay = Math.exp(-5.2 * dt);
      const osc = Math.cos(dt * Math.PI * 3.5);
      const liveValue = endVal * decay * osc;
      const anchorOffsetPx = bendDeflectionPx(liveValue, geometry, appearance);
      result[col] = {
        note,
        offsetPx: anchorOffsetPx,
        anchorOffsetPx,
        liveValue,
        maxValue,
        tension: clamp01(Math.abs(liveValue) / 4.5) * (1 - dt),
        active: false,
        color: laneNoteColor(note, appearance),
      };
    }
  }
  return result;
}

function traceBentStringHorizontal(
  ctx: CanvasRenderingContext2D,
  baseY: number,
  hitX: number,
  width: number,
  offsetY: number,
): void {
  const tipY = baseY + offsetY;
  ctx.beginPath();
  ctx.moveTo(0, baseY);
  ctx.bezierCurveTo(hitX * 0.22, baseY, hitX * 0.72, tipY, hitX, tipY);
  ctx.bezierCurveTo(
    hitX + (width - hitX) * 0.18, tipY,
    hitX + (width - hitX) * 0.56, baseY,
    width, baseY,
  );
}

function traceBentStringVertical(
  ctx: CanvasRenderingContext2D,
  baseX: number,
  hitY: number,
  height: number,
  offsetX: number,
): void {
  const tipX = baseX + offsetX;
  ctx.beginPath();
  ctx.moveTo(baseX, 0);
  ctx.bezierCurveTo(baseX, hitY * 0.44, tipX, hitY * 0.8, tipX, hitY);
  ctx.bezierCurveTo(
    tipX, hitY + (height - hitY) * 0.28,
    baseX, hitY + (height - hitY) * 0.86,
    baseX, height,
  );
}

function drawStringLines(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  effects: HitEffects,
  effectClockMs: number,
  approaches: Array<StringApproach | null>,
  activeBends: Array<ActiveStringBend | null>,
): void {
  const { stringXs, stringYs, width, height, hitX, hitY, gap, unit, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  const softEnds = appearance.backgroundMode === 'black';
  ctx.save();
  const baseWidth = Math.max(0.8, appearance.stringWidth * unit * 1.15);
  const count = horizontal ? stringYs.length : stringXs.length;

  if (horizontal) {
    const stroke = ctx.createLinearGradient(0, 0, width, 0);
    stroke.addColorStop(0, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.18));
    stroke.addColorStop(0.18, rgba(appearance.stringColor, appearance.stringOpacity));
    stroke.addColorStop(0.82, rgba(appearance.stringColor, appearance.stringOpacity));
    stroke.addColorStop(1, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.34));
    for (let i = 0; i < count; i += 1) {
      const y = stringYs[i];
      const gauge = count > 1 ? 1.18 - (i / (count - 1)) * 0.32 : 1;
      const bend = activeBends[i];

      if (bend && Math.abs(bend.offsetPx) > 0.6) {
        const hotColor = mixHex(bend.color, '#ffffff', 0.35 + 0.3 * bend.tension);
        const sparkGold = '#ffd166';
        // Subtle resting axis ghost so the eye reads how far the string is stretched.
        ctx.strokeStyle = rgba(appearance.stringColor, appearance.stringOpacity * 0.22);
        ctx.lineWidth = Math.max(0.6, baseWidth * gauge * 0.75);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();

        // Harmonic standing-wave ghost wires vibrating beside the bent string.
        if (bend.tension > 0.08) {
          const vib = Math.max(1.2, unit * 2.5 * bend.tension);
          ctx.strokeStyle = rgba(sparkGold, 0.26 * bend.tension);
          ctx.lineWidth = Math.max(0.7, baseWidth * 0.85);
          traceBentStringHorizontal(ctx, y, hitX, width, bend.offsetPx - vib);
          ctx.stroke();
          traceBentStringHorizontal(ctx, y, hitX, width, bend.offsetPx + vib);
          ctx.stroke();
        }

        // Luminous tension aura along the physically bent string.
        const auraGrad = ctx.createLinearGradient(0, 0, width, 0);
        const hitStop = clamp(hitX / Math.max(1, width), 0.05, 0.95);
        auraGrad.addColorStop(0, rgba(bend.color, 0));
        auraGrad.addColorStop(Math.max(0, hitStop - 0.12), rgba(bend.color, 0.3 * (0.35 + bend.tension)));
        auraGrad.addColorStop(hitStop, rgba(sparkGold, 0.52 * (0.4 + bend.tension)));
        auraGrad.addColorStop(Math.min(1, hitStop + 0.35), rgba(bend.color, 0.24 * (0.35 + bend.tension)));
        auraGrad.addColorStop(1, rgba(bend.color, 0));
        ctx.strokeStyle = auraGrad;
        ctx.lineWidth = Math.max(2.6, baseWidth * (3.6 + bend.tension * 3.4));
        traceBentStringHorizontal(ctx, y, hitX, width, bend.offsetPx);
        ctx.stroke();

        // Crisp taut bent string core.
        const coreGrad = ctx.createLinearGradient(0, 0, width, 0);
        coreGrad.addColorStop(0, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.2));
        coreGrad.addColorStop(Math.max(0, hitStop - 0.1), rgba(bend.color, 0.72 + bend.tension * 0.25));
        coreGrad.addColorStop(hitStop, rgba('#ffffff', 0.82 + bend.tension * 0.18));
        coreGrad.addColorStop(Math.min(1, hitStop + 0.38), rgba(hotColor, 0.62 + bend.tension * 0.26));
        coreGrad.addColorStop(1, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.34));
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = Math.max(1.1, baseWidth * gauge * (1.25 + bend.tension * 0.45));
        traceBentStringHorizontal(ctx, y, hitX, width, bend.offsetPx);
        ctx.stroke();
        continue;
      }

      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(0.75, baseWidth * gauge);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();

      const approach = approaches[i];
      if (approach && approach.proximity > 0.08) {
        const p = approach.proximity;
        const reach = Math.min((width - hitX) * 0.42, gap * 3.2);
        const glow = ctx.createLinearGradient(hitX, y, hitX + reach, y);
        glow.addColorStop(0, rgba(approach.color, 0.34 * p));
        glow.addColorStop(1, rgba(approach.color, 0));
        ctx.save();
        ctx.strokeStyle = glow;
        ctx.lineWidth = Math.max(1.4, baseWidth * 2.1);
        ctx.beginPath();
        ctx.moveTo(hitX, y);
        ctx.lineTo(hitX + reach, y);
        ctx.stroke();
        ctx.restore();
      }

      if (appearance.hitFlash > 0.02) {
        const flash = effects.pointFlash(effectClockMs, hitX, y, Math.max(4, gap * 0.45));
        if (flash) {
          const reach = Math.min((width - hitX) * 0.65, gap * 5.2);
          const spill = Math.min(hitX - (softEnds ? 36 : 4), gap * 0.8);
          const pulse = flash.energy * clamp01(appearance.hitFlash);
          const beam = ctx.createLinearGradient(hitX - Math.max(4, spill), y, hitX + reach, y);
          beam.addColorStop(0, rgba(flash.color, 0));
          beam.addColorStop(0.14, rgba('#ffffff', 0.78 * pulse));
          beam.addColorStop(0.32, rgba(flash.color, 0.44 * pulse));
          beam.addColorStop(1, rgba(flash.color, 0));
          ctx.save();
          ctx.strokeStyle = beam;
          ctx.lineWidth = Math.max(1.8, baseWidth * 2.8);
          ctx.beginPath();
          ctx.moveTo(Math.max(0, hitX - Math.max(4, spill)), y);
          ctx.lineTo(Math.min(width, hitX + reach), y);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    ctx.restore();
    return;
  }

  const stroke = ctx.createLinearGradient(0, 0, 0, height);
  stroke.addColorStop(0, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.34));
  stroke.addColorStop(0.2, rgba(appearance.stringColor, appearance.stringOpacity));
  stroke.addColorStop(0.8, rgba(appearance.stringColor, appearance.stringOpacity));
  stroke.addColorStop(1, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.16));
  for (let i = 0; i < count; i += 1) {
    const x = stringXs[i];
    // Gently taper string gauge from lowest (thickest) to highest (thinnest).
    const gauge = count > 1 ? 1.18 - (i / (count - 1)) * 0.32 : 1;
    const bend = activeBends[i];

    if (bend && Math.abs(bend.offsetPx) > 0.6) {
      const hotColor = mixHex(bend.color, '#ffffff', 0.35 + 0.3 * bend.tension);
      const sparkGold = '#ffd166';
      // Faint resting axis ghost.
      ctx.strokeStyle = rgba(appearance.stringColor, appearance.stringOpacity * 0.22);
      ctx.lineWidth = Math.max(0.6, baseWidth * gauge * 0.75);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();

      // Harmonic standing-wave ghost wires vibrating around the bent string.
      if (bend.tension > 0.08) {
        const vib = Math.max(1.2, unit * 2.5 * bend.tension);
        ctx.strokeStyle = rgba(sparkGold, 0.26 * bend.tension);
        ctx.lineWidth = Math.max(0.7, baseWidth * 0.85);
        traceBentStringVertical(ctx, x, hitY, height, bend.offsetPx - vib);
        ctx.stroke();
        traceBentStringVertical(ctx, x, hitY, height, bend.offsetPx + vib);
        ctx.stroke();
      }

      // Luminous tension aura along the physically bent string.
      const auraGrad = ctx.createLinearGradient(0, 0, 0, height);
      const hitStop = clamp(hitY / Math.max(1, height), 0.05, 0.95);
      auraGrad.addColorStop(0, rgba(bend.color, 0));
      auraGrad.addColorStop(Math.max(0, hitStop - 0.38), rgba(bend.color, 0.24 * (0.35 + bend.tension)));
      auraGrad.addColorStop(hitStop, rgba(sparkGold, 0.52 * (0.4 + bend.tension)));
      auraGrad.addColorStop(Math.min(1, hitStop + 0.14), rgba(bend.color, 0.28 * (0.35 + bend.tension)));
      auraGrad.addColorStop(1, rgba(bend.color, 0));
      ctx.strokeStyle = auraGrad;
      ctx.lineWidth = Math.max(2.6, baseWidth * (3.6 + bend.tension * 3.4));
      traceBentStringVertical(ctx, x, hitY, height, bend.offsetPx);
      ctx.stroke();

      // Crisp taut bent string core.
      const coreGrad = ctx.createLinearGradient(0, 0, 0, height);
      coreGrad.addColorStop(0, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.34));
      coreGrad.addColorStop(Math.max(0, hitStop - 0.4), rgba(hotColor, 0.62 + bend.tension * 0.26));
      coreGrad.addColorStop(hitStop, rgba('#ffffff', 0.82 + bend.tension * 0.18));
      coreGrad.addColorStop(Math.min(1, hitStop + 0.12), rgba(bend.color, 0.7 + bend.tension * 0.25));
      coreGrad.addColorStop(1, rgba(appearance.stringColor, softEnds ? 0 : appearance.stringOpacity * 0.16));
      ctx.strokeStyle = coreGrad;
      ctx.lineWidth = Math.max(1.1, baseWidth * gauge * (1.25 + bend.tension * 0.45));
      traceBentStringVertical(ctx, x, hitY, height, bend.offsetPx);
      ctx.stroke();
      continue;
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.75, baseWidth * gauge);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();

    // Anticipation glow as a note approaches the judgement line on this string.
    const approach = approaches[i];
    if (approach && approach.proximity > 0.08) {
      const p = approach.proximity;
      const reach = Math.min(hitY * 0.42, gap * 2.4);
      const glow = ctx.createLinearGradient(x, hitY - reach, x, hitY);
      glow.addColorStop(0, rgba(approach.color, 0));
      glow.addColorStop(1, rgba(approach.color, 0.34 * p));
      ctx.save();
      ctx.strokeStyle = glow;
      ctx.lineWidth = Math.max(1.4, baseWidth * 2.1);
      ctx.beginPath();
      ctx.moveTo(x, hitY - reach);
      ctx.lineTo(x, hitY);
      ctx.stroke();
      ctx.restore();
    }

    // Per-string resonance pulse rising from the judgement line on impact.
    if (appearance.hitFlash > 0.02) {
      const flash = effects.pointFlash(effectClockMs, x, hitY, Math.max(4, gap * 0.45));
      if (flash) {
        const reach = Math.min(hitY * 0.68, gap * 4.2);
        const spill = Math.min(height - hitY - (softEnds ? 36 : 4), gap * 0.65);
        const pulse = flash.energy * clamp01(appearance.hitFlash);
        const beam = ctx.createLinearGradient(x, hitY - reach, x, hitY + Math.max(4, spill));
        beam.addColorStop(0, rgba(flash.color, 0));
        beam.addColorStop(0.68, rgba(flash.color, 0.44 * pulse));
        beam.addColorStop(0.84, rgba('#ffffff', 0.78 * pulse));
        beam.addColorStop(1, rgba(flash.color, 0));
        ctx.save();
        ctx.strokeStyle = beam;
        ctx.lineWidth = Math.max(1.8, baseWidth * 2.8);
        ctx.beginPath();
        ctx.moveTo(x, hitY - reach);
        ctx.lineTo(x, Math.min(height, hitY + Math.max(4, spill)));
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

/**
 * Compute visible half-beat guide ticks for the current frame.
 * Larger ticks sit higher on screen (`minY`), smaller ticks sit lower (`maxY`).
 */
export function visibleBeatGuideTickRange(
  visualTick: number,
  hitY: number,
  minY: number,
  maxY: number,
  pxPerTick: number,
): { first: number; last: number; step: number } {
  const step = TICKS_PER_QUARTER / 2;
  const safeScale = Math.max(0.0001, pxPerTick);
  const lowestTick = visualTick - (maxY - hitY) / safeScale;
  const highestTick = visualTick + (hitY - minY) / safeScale;
  return {
    first: Math.ceil(lowestTick / step) * step,
    last: highestTick,
    step,
  };
}

function drawBeatGuides(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  score: LoadedScore,
  settings: ProjectSettings,
  frame: LaneFrame,
): void {
  const opacity = clamp01(appearance.beatGuideOpacity);
  if (opacity <= 0.001) return;
  const { hitX, hitY, pxPerTick, pxPerMs, left, right, top, bottom, width, gap, unit, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  const step = TICKS_PER_QUARTER / 2;
  const beats: Array<{ pos: number; bar: boolean; quarter: boolean }> = [];

  if (horizontal) {
    const minX = hitX - gap * 0.4;
    const maxX = width + gap;
    if (settings.layout.spacing === 'time') {
      const pastMs = Math.max(0, (hitX - minX) / Math.max(0.0001, pxPerMs));
      const aheadMs = Math.max(0, (maxX - hitX) / Math.max(0.0001, pxPerMs));
      const firstTick = tickAtTime(score.timeline, Math.max(0, frame.visualMs - pastMs));
      const lastTick = tickAtTime(score.timeline, Math.min(score.timeline.durationMs, frame.visualMs + aheadMs));
      for (let tick = Math.ceil(firstTick / step) * step; tick <= lastTick; tick += step) {
        const ms = timeAtTick(score.timeline, tick);
        const x = hitX + (ms - frame.visualMs) * pxPerMs;
        if (x < minX || x > maxX) continue;
        beats.push({
          pos: x,
          bar: Math.abs(tick % (TICKS_PER_QUARTER * 4)) < 0.5,
          quarter: Math.abs(tick % TICKS_PER_QUARTER) < 0.5,
        });
      }
    } else {
      const safeScale = Math.max(0.0001, pxPerTick);
      const first = Math.ceil((frame.visualTick - (hitX - minX) / safeScale) / step) * step;
      const last = frame.visualTick + (maxX - hitX) / safeScale;
      for (let tick = first; tick <= last; tick += step) {
        const x = hitX + (tick - frame.visualTick) * pxPerTick;
        if (x < minX || x > maxX) continue;
        beats.push({
          pos: x,
          bar: Math.abs(tick % (TICKS_PER_QUARTER * 4)) < 0.5,
          quarter: Math.abs(tick % TICKS_PER_QUARTER) < 0.5,
        });
      }
    }
    ctx.save();
    ctx.strokeStyle = rgba(appearance.stringColor, opacity);
    for (const beat of beats) {
      ctx.globalAlpha = beat.bar ? 1 : (beat.quarter ? 0.52 : 0.24);
      ctx.lineWidth = beat.bar ? Math.max(0.9, unit * 1.25) : Math.max(0.6, unit * 0.85);
      ctx.beginPath();
      ctx.moveTo(beat.pos, top - gap * 0.26);
      ctx.lineTo(beat.pos, bottom + gap * 0.26);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const maxY = hitY + gap * 0.4;
  const minY = -gap;
  if (settings.layout.spacing === 'time') {
    const pastMs = Math.max(0, (maxY - hitY) / Math.max(0.0001, pxPerMs));
    const aheadMs = Math.max(0, (hitY - minY) / Math.max(0.0001, pxPerMs));
    const firstTick = tickAtTime(score.timeline, Math.max(0, frame.visualMs - pastMs));
    const lastTick = tickAtTime(score.timeline, Math.min(score.timeline.durationMs, frame.visualMs + aheadMs));
    for (let tick = Math.ceil(firstTick / step) * step; tick <= lastTick; tick += step) {
      const ms = timeAtTick(score.timeline, tick);
      const y = hitY - (ms - frame.visualMs) * pxPerMs;
      if (y < minY || y > maxY) continue;
      beats.push({
        pos: y,
        bar: Math.abs(tick % (TICKS_PER_QUARTER * 4)) < 0.5,
        quarter: Math.abs(tick % TICKS_PER_QUARTER) < 0.5,
      });
    }
  } else {
    const { first, last } = visibleBeatGuideTickRange(frame.visualTick, hitY, minY, maxY, pxPerTick);
    for (let tick = first; tick <= last; tick += step) {
      const y = hitY - (tick - frame.visualTick) * pxPerTick;
      if (y < minY || y > maxY) continue;
      beats.push({
        pos: y,
        bar: Math.abs(tick % (TICKS_PER_QUARTER * 4)) < 0.5,
        quarter: Math.abs(tick % TICKS_PER_QUARTER) < 0.5,
      });
    }
  }
  ctx.save();
  ctx.strokeStyle = rgba(appearance.stringColor, opacity);
  for (const beat of beats) {
    ctx.globalAlpha = beat.bar ? 1 : (beat.quarter ? 0.52 : 0.24);
    ctx.lineWidth = beat.bar ? Math.max(0.9, unit * 1.25) : Math.max(0.6, unit * 0.85);
    ctx.beginPath();
    ctx.moveTo(left - gap * 0.26, beat.pos);
    ctx.lineTo(right + gap * 0.26, beat.pos);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw the connector between a hammer-on / pull-off / slur / slide origin and
 * its destination. The connector is drawn before the note heads, so both
 * capsules look joined; once the origin is hit, the link grows out of the hit
 * line until the destination itself reaches it.
 */
export interface MergedGroup {
  notes: LaneNote[];
}

export interface MergedPlan {
  groups: MergedGroup[];
  /** Every note that participates in a merged body. */
  mergedIds: Set<number>;
  /** Source notes whose link is replaced by a merged body. */
  mergedSourceIds: Set<number>;
}

/** One merge plan per notes array, rebuilt only when an input changes. */
const mergedPlanCache = new WeakMap<LaneNote[], { key: string; plan: MergedPlan }>();

function mergedPlanKey(
  settings: ProjectSettings,
  appearance: AppearanceSettings,
  geometry: LaneGeometry,
): string {
  // Every input the plan reads: orientation & spacing pick the distance metric,
  // appearance flags decide eligibility, and geometry scales set both the merge
  // limit and the measured distance.
  return [
    geometry.orientation,
    settings.layout.spacing,
    appearance.mergeNearShapes ? 1 : 0,
    appearance.mergeDistance,
    appearance.connectLegato ? 1 : 0,
    appearance.connectSlide ? 1 : 0,
    appearance.noteShape,
    appearance.harmonicDiamond ? 1 : 0,
    geometry.noteW.toFixed(3),
    geometry.noteH.toFixed(3),
    geometry.pxPerTick.toFixed(4),
    geometry.pxPerMs.toFixed(4),
  ].join('|');
}

/**
 * Decide which connected notes are close enough to become one continuous
 * shape. Only same-string, non-harmonic/non-text links can merge; everything
 * else keeps a connector line. The distance is measured in the current layout
 * (note heights), so it stays proportional on every resolution.
 *
 * The plan is frame-independent, so it is cached per notes array; the
 * union-find pass over the whole track no longer runs on every frame (it used
 * to be the biggest per-frame cost on long scores during export).
 */
export function planMergedGroups(
  notes: LaneNote[],
  settings: ProjectSettings,
  appearance: AppearanceSettings,
  geometry: LaneGeometry,
): MergedPlan {
  if (!appearance.mergeNearShapes) {
    return { groups: [], mergedIds: new Set(), mergedSourceIds: new Set() };
  }
  const key = mergedPlanKey(settings, appearance, geometry);
  const cached = mergedPlanCache.get(notes);
  if (cached && cached.key === key) return cached.plan;
  const plan = buildMergedPlan(notes, settings, appearance, geometry);
  mergedPlanCache.set(notes, { key, plan });
  return plan;
}

function buildMergedPlan(
  notes: LaneNote[],
  settings: ProjectSettings,
  appearance: AppearanceSettings,
  geometry: LaneGeometry,
): MergedPlan {
  const empty: MergedPlan = { groups: [], mergedIds: new Set(), mergedSourceIds: new Set() };
  const withLinks = notes.filter((note) => note.link);
  if (withLinks.length === 0) return empty;

  const byId = new Map<number, LaneNote>();
  for (const note of notes) byId.set(note.id, note);
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let current = id;
    while (parent.has(current) && parent.get(current) !== current) current = parent.get(current)!;
    return current;
  };
  const union = (a: number, b: number): void => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const axisSize = geometry.orientation === 'horizontal' ? geometry.noteW : geometry.noteH;
  const limit = axisSize * clamp(appearance.mergeDistance || 1.6, 0.5, 4);
  const timeMode = settings.layout.spacing === 'time';
  const eligibleShape = (note: LaneNote): boolean => {
    const shape = resolvedNoteShape(note, appearance);
    return shape === 'circle' || shape === 'capsule' || shape === 'square';
  };
  const mergedSourceIds = new Set<number>();

  for (const note of withLinks) {
    const link = note.link!;
    if (link.kind === 'legato' && !appearance.connectLegato) continue;
    if (link.kind === 'slide' && !appearance.connectSlide) continue;
    const target = byId.get(link.targetId);
    if (!target || target.tick <= note.tick) continue;
    if (note.string !== target.string) continue;
    if (!eligibleShape(note) || !eligibleShape(target)) continue;
    const distance = timeMode
      ? Math.abs(target.timeMs - note.timeMs) * geometry.pxPerMs
      : Math.abs(target.tick - note.tick) * geometry.pxPerTick;
    if (!(distance <= limit)) continue;
    union(note.id, target.id);
    mergedSourceIds.add(note.id);
  }

  if (parent.size === 0) return empty;
  const buckets = new Map<number, LaneNote[]>();
  for (const note of notes) {
    if (!parent.has(note.id)) continue;
    const root = find(note.id);
    const list = buckets.get(root);
    if (list) list.push(note);
    else buckets.set(root, [note]);
  }
  const groups: MergedGroup[] = [];
  const mergedIds = new Set<number>();
  for (const groupNotes of buckets.values()) {
    if (groupNotes.length < 2) continue;
    groupNotes.sort((a, b) => a.tick - b.tick || a.string - b.string);
    groups.push({ notes: groupNotes });
    for (const note of groupNotes) mergedIds.add(note.id);
  }
  return { groups, mergedIds, mergedSourceIds };
}

/** Paint the continuous body shared by a merged group of notes. */
function drawMergedBodies(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  settings: ProjectSettings,
  frame: LaneFrame,
  groups: MergedGroup[],
): void {
  if (groups.length === 0) return;
  const horizontal = geometry.orientation === 'horizontal';
  for (const group of groups) {
    const first = group.notes[0];
    const last = group.notes[group.notes.length - 1];
    const pFirst = mapNotePos(first, settings, frame, geometry);
    const pLast = mapNotePos(last, settings, frame, geometry);

    if (horizontal) {
      if (pLast.x < geometry.hitX - geometry.noteW * 2) continue;
      if (pFirst.x > geometry.width + geometry.noteW * 3) continue;
      const shape = resolvedNoteShape(first, appearance);
      const bodyH = geometry.noteH;
      const leftEdge = pFirst.x - geometry.noteW / 2;
      const rightEdge = pLast.x + geometry.noteW / 2;
      const bodyW = Math.max(geometry.noteW, rightEdge - leftEdge);
      const centerX = (leftEdge + rightEdge) / 2;
      const centerY = pFirst.y;
      const radius = shape === 'circle'
        ? bodyH / 2
        : shape === 'square'
          ? Math.min(bodyW, bodyH) * 0.1
          : Math.min(bodyW, bodyH) * appearance.noteRadius;
      const leftColor = laneNoteColor(first, appearance);
      const rightColor = laneNoteColor(last, appearance);
      const proximity = clamp01(1 - (pFirst.x - geometry.hitX) / Math.max(1, geometry.noteW * 4.5));
      ctx.save();
      const halo = noteGlow(leftColor);
      if (halo && appearance.noteGlow > 0.02) {
        const haloH = bodyH * (1.9 + appearance.noteGlow * 1.3 + proximity * 0.5);
        const haloW = bodyW * (1.1 + appearance.noteGlow * 0.5) + haloH * 0.45;
        ctx.globalAlpha = 0.3 + appearance.noteGlow * 0.4 + proximity * 0.25;
        ctx.drawImage(halo, centerX - haloW / 2, centerY - haloH / 2, haloW, haloH);
        ctx.globalAlpha = 1;
      }
      const gradient = ctx.createLinearGradient(leftEdge, 0, rightEdge, 0);
      gradient.addColorStop(0, mix(leftColor, '#ffffff', 0.16));
      gradient.addColorStop(0.5, leftColor);
      gradient.addColorStop(1, mix(rightColor, '#000000', 0.16));
      roundRectPath(ctx, leftEdge, centerY - bodyH / 2, bodyW, bodyH, radius);
      ctx.fillStyle = gradient;
      ctx.shadowColor = rgba(leftColor, 0.72);
      ctx.shadowBlur = geometry.unit * (6 + appearance.noteGlow * 16 + proximity * 10);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.save();
      roundRectPath(ctx, leftEdge, centerY - bodyH / 2, bodyW, bodyH, radius);
      ctx.clip();
      const sheen = ctx.createLinearGradient(0, centerY - bodyH / 2, 0, centerY + bodyH * 0.1);
      sheen.addColorStop(0, 'rgba(255,255,255,0.26)');
      sheen.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(leftEdge, centerY - bodyH / 2, bodyW, bodyH * 0.6);
      ctx.restore();

      roundRectPath(ctx, leftEdge, centerY - bodyH / 2, bodyW, bodyH, radius);
      ctx.strokeStyle = `rgba(255,255,255,${(0.28 + appearance.noteBorder * 0.36).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, geometry.unit * 1.3);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    const bottomCenter = pFirst.y;
    const topCenter = pLast.y;
    if (bottomCenter < -geometry.noteH * 3) continue;
    if (topCenter > geometry.hitY + geometry.noteH * 2) continue;
    const positioned = group.notes.map((note) => ({
      note,
      headY: mapNotePos(note, settings, frame, geometry).y,
      hit: frame.clockMs > note.timeMs + 0.01,
    }));
    const shape = resolvedNoteShape(first, appearance);
    const font = `900 ${geometry.fontSize.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
    ctx.save();
    ctx.font = font;
    let width = shape === 'circle' ? geometry.noteH : geometry.noteW;
    const pad = shape === 'circle' ? geometry.noteH * 0.72 : geometry.noteH * 0.55;
    for (const entry of positioned) {
      width = Math.max(width, ctx.measureText(entry.note.text).width + pad);
    }
    width = Math.min(width, geometry.gap * 0.98);
    const top = topCenter - geometry.noteH / 2;
    const bottom = bottomCenter + geometry.noteH / 2;
    const radius = shape === 'circle'
      ? width / 2
      : shape === 'square'
        ? Math.min(width, geometry.noteH) * 0.1
        : Math.min(width, geometry.noteH) * appearance.noteRadius;
    const bottomColor = laneNoteColor(first, appearance);
    const topColor = laneNoteColor(last, appearance);
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, mix(topColor, '#ffffff', 0.16));
    gradient.addColorStop(0.5, topColor);
    gradient.addColorStop(1, mix(bottomColor, '#000000', 0.16));
    ctx.beginPath();
    ctx.rect(0, 0, geometry.width, geometry.hitY + geometry.noteH * 0.25);
    ctx.clip();
    const centerX = pFirst.x;
    const centerY = (top + bottom) / 2;
    const proximity = clamp01(1 - (geometry.hitY - bottomCenter) / Math.max(1, geometry.noteH * 4.5));
    const halo = noteGlow(bottomColor);
    if (halo && appearance.noteGlow > 0.02) {
      const haloW = width * (1.9 + appearance.noteGlow * 1.3 + proximity * 0.5);
      const haloH = (bottom - top) * (1.1 + appearance.noteGlow * 0.5) + haloW * 0.45;
      ctx.globalAlpha = 0.3 + appearance.noteGlow * 0.4 + proximity * 0.25;
      ctx.drawImage(halo, centerX - haloW / 2, centerY - haloH / 2, haloW, haloH);
      ctx.globalAlpha = 1;
    }
    const bodyH = Math.max(geometry.noteH, bottom - top);
    roundRectPath(ctx, centerX - width / 2, top, width, bodyH, radius);
    ctx.fillStyle = gradient;
    ctx.shadowColor = rgba(bottomColor, 0.72);
    ctx.shadowBlur = geometry.unit * (6 + appearance.noteGlow * 16 + proximity * 10);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.save();
    roundRectPath(ctx, centerX - width / 2, top, width, bodyH, radius);
    ctx.clip();
    const sheen = ctx.createLinearGradient(centerX - width / 2, top, centerX + width / 2, top + Math.min(bodyH, geometry.noteH * 1.6));
    sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(centerX - width / 2, top, width, bodyH);
    ctx.restore();

    roundRectPath(ctx, centerX - width / 2, top, width, bodyH, radius);
    ctx.strokeStyle = `rgba(255,255,255,${(0.28 + appearance.noteBorder * 0.36).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.8, geometry.unit * 1.3);
    ctx.stroke();
    ctx.restore();
  }
}

function drawNoteLinks(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  settings: ProjectSettings,
  frame: LaneFrame,
  notes: LaneNote[],
  from: number,
  to: number,
  mergedSourceIds: Set<number>,
): void {
  const timeMode = settings.layout.spacing === 'time';
  const horizontal = geometry.orientation === 'horizontal';
  const style = appearance.connectionStyle;
  for (let index = from; index < to; index += 1) {
    const note = notes[index];
    const link = note.link;
    if (!link) continue;
    if (mergedSourceIds.has(note.id)) continue;
    if (link.kind === 'legato' && !appearance.connectLegato) continue;
    if (link.kind === 'slide' && !appearance.connectSlide) continue;

    const originHit = frame.clockMs > note.timeMs + 0.01;
    let x0: number;
    let y0: number;
    let x1: number;
    let y1: number;
    let ctrlX: number;
    let ctrlY: number;

    if (horizontal) {
      const originX = timeMode
        ? geometry.hitX + (note.timeMs - frame.visualMs) * geometry.pxPerMs
        : geometry.hitX + (note.tick - frame.visualTick) * geometry.pxPerTick;
      const targetX = timeMode
        ? geometry.hitX + (link.targetTimeMs - frame.visualMs) * geometry.pxPerMs
        : geometry.hitX + (link.targetTick - frame.visualTick) * geometry.pxPerTick;
      x0 = originHit ? geometry.hitX : Math.max(originX, geometry.hitX);
      x1 = targetX - geometry.noteW * 0.46;
      if (x1 <= x0 + 2) continue;
      if (x0 < -geometry.noteW * 2) continue;
      if (targetX > geometry.width + geometry.noteW * 8) continue;
      y0 = geometry.stringYs[clamp(note.string - 1, 0, geometry.stringYs.length - 1)] ?? geometry.cy;
      y1 = geometry.stringYs[clamp(link.targetString - 1, 0, geometry.stringYs.length - 1)] ?? geometry.cy;
      const sameString = Math.abs(y1 - y0) < 1;
      const side = note.string > geometry.stringCount / 2 ? -1 : 1;
      const bow = sameString
        ? Math.min(geometry.noteH * 0.92, Math.abs(x1 - x0) * 0.22)
        : Math.min(geometry.noteH * 0.7, Math.hypot(x1 - x0, y1 - y0) * 0.12);
      ctrlX = (x0 + x1) / 2;
      ctrlY = (y0 + y1) / 2 + side * bow;
    } else {
      const targetY = timeMode
        ? geometry.hitY - (link.targetTimeMs - frame.visualMs) * geometry.pxPerMs
        : geometry.hitY - (link.targetTick - frame.visualTick) * geometry.pxPerTick;
      const originY = timeMode
        ? geometry.hitY - (note.timeMs - frame.visualMs) * geometry.pxPerMs
        : geometry.hitY - (note.tick - frame.visualTick) * geometry.pxPerTick;
      y0 = originHit ? geometry.hitY : Math.min(originY, geometry.hitY);
      x0 = geometry.stringXs[clamp(note.string - 1, 0, geometry.stringXs.length - 1)] ?? geometry.cx;
      x1 = geometry.stringXs[clamp(link.targetString - 1, 0, geometry.stringXs.length - 1)] ?? geometry.cx;
      y1 = targetY + geometry.noteH * 0.46;
      if (y1 >= y0 - 2) continue;
      if (y0 > geometry.height + geometry.noteH * 2) continue;
      if (targetY < -geometry.noteH * 8) continue;
      const sameString = Math.abs(x1 - x0) < 1;
      const side = note.string > geometry.stringCount / 2 ? -1 : 1;
      const bow = sameString
        ? Math.min(geometry.noteW * 0.92, Math.abs(y1 - y0) * 0.22)
        : Math.min(geometry.noteW * 0.7, Math.hypot(x1 - x0, y1 - y0) * 0.12);
      ctrlX = (x0 + x1) / 2 + side * bow;
      ctrlY = (y0 + y1) / 2;
    }

    const color = laneNoteColor(note, appearance);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const path = () => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(ctrlX, ctrlY, x1, y1);
    };

    if (style === 'ribbon') {
      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      gradient.addColorStop(0, rgba(color, originHit ? 0.18 : 0.32));
      gradient.addColorStop(0.6, rgba(color, 0.4));
      gradient.addColorStop(1, rgba(color, 0.58));
      ctx.strokeStyle = gradient;
      ctx.lineWidth = Math.max(2, (horizontal ? geometry.noteH : geometry.noteW) * 0.2);
      ctx.shadowColor = rgba(color, 0.42);
      ctx.shadowBlur = geometry.unit * 9;
      path();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgba('#ffffff', originHit ? 0.24 : 0.42);
      ctx.lineWidth = Math.max(0.8, (horizontal ? geometry.noteH : geometry.noteW) * 0.045);
      path();
      ctx.stroke();
    } else {
      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      gradient.addColorStop(0, rgba(color, originHit ? 0.26 : 0.55));
      gradient.addColorStop(1, rgba(color, 0.78));
      ctx.strokeStyle = gradient;
      ctx.lineWidth = Math.max(1, (horizontal ? geometry.noteH : geometry.noteW) * 0.12);
      if (style === 'dashed') ctx.setLineDash([geometry.noteH * 0.55, geometry.noteH * 0.36]);
      ctx.shadowColor = rgba(color, 0.4);
      ctx.shadowBlur = geometry.unit * 7;
      path();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
    }

    if (link.kind === 'slide') {
      const angle = Math.atan2(y1 - ctrlY, x1 - ctrlX);
      const size = Math.max(4, geometry.noteW * 0.2);
      ctx.fillStyle = rgba(color, 0.88);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - Math.cos(angle - 0.42) * size, y1 - Math.sin(angle - 0.42) * size);
      ctx.lineTo(x1 - Math.cos(angle + 0.42) * size, y1 - Math.sin(angle + 0.42) * size);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Draw a sleek luminous strum bridge connecting simultaneous chord notes
 * (same tick & voice, chordSize >= 2) horizontally in vertical mode or
 * vertically in horizontal mode.
 */
function drawChordBridges(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  visible: VisibleNote[],
  light: boolean,
): void {
  if (appearance.showChordBridges === false || visible.length < 2) return;
  const horizontal = geometry.orientation === 'horizontal';
  const byKey = new Map<string, VisibleNote[]>();
  for (const entry of visible) {
    if (entry.note.chordSize < 2) continue;
    if (horizontal ? entry.x + geometry.noteW * 0.6 < geometry.hitX : entry.y - geometry.noteH * 0.6 > geometry.hitY) continue;
    const key = `${entry.note.tick}|${entry.note.voiceIndex ?? 0}`;
    const list = byKey.get(key);
    if (list) list.push(entry);
    else byKey.set(key, [entry]);
  }
  if (byKey.size === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    if (horizontal) {
      let topEntry = group[0];
      let bottomEntry = group[0];
      for (const item of group) {
        if (item.y < topEntry.y) topEntry = item;
        if (item.y > bottomEntry.y) bottomEntry = item;
      }
      if (bottomEntry.y - topEntry.y < 4) continue;
      const x = topEntry.x;
      const proximity = clamp01(1 - (x - geometry.hitX) / Math.max(1, geometry.noteW * 4.5));
      const topColor = laneNoteColor(topEntry.note, appearance);
      const bottomColor = laneNoteColor(bottomEntry.note, appearance);

      const bandGrad = ctx.createLinearGradient(x, topEntry.y, x, bottomEntry.y);
      bandGrad.addColorStop(0, rgba(topColor, light ? 0.34 : 0.42 + proximity * 0.24));
      bandGrad.addColorStop(0.5, rgba(mix(topColor, bottomColor, 0.5), light ? 0.24 : 0.34 + proximity * 0.24));
      bandGrad.addColorStop(1, rgba(bottomColor, light ? 0.34 : 0.42 + proximity * 0.24));
      ctx.strokeStyle = bandGrad;
      ctx.lineWidth = Math.max(3, geometry.noteW * 0.22);
      ctx.beginPath();
      ctx.moveTo(x, topEntry.y);
      ctx.lineTo(x, bottomEntry.y);
      ctx.stroke();

      const coreGrad = ctx.createLinearGradient(x, topEntry.y, x, bottomEntry.y);
      coreGrad.addColorStop(0, rgba(light ? topColor : '#ffffff', light ? 0.55 : 0.58 + proximity * 0.28));
      coreGrad.addColorStop(0.5, rgba(light ? appearance.accent : '#ffffff', light ? 0.7 : 0.8 + proximity * 0.18));
      coreGrad.addColorStop(1, rgba(light ? bottomColor : '#ffffff', light ? 0.55 : 0.58 + proximity * 0.28));
      ctx.strokeStyle = coreGrad;
      ctx.lineWidth = Math.max(1, geometry.unit * (1.8 + proximity * 0.8));
      ctx.beginPath();
      ctx.moveTo(x, topEntry.y);
      ctx.lineTo(x, bottomEntry.y);
      ctx.stroke();
      continue;
    }

    let leftEntry = group[0];
    let rightEntry = group[0];
    for (const item of group) {
      if (item.x < leftEntry.x) leftEntry = item;
      if (item.x > rightEntry.x) rightEntry = item;
    }
    if (rightEntry.x - leftEntry.x < 4) continue;
    const y = leftEntry.y;
    const proximity = clamp01(1 - (geometry.hitY - y) / Math.max(1, geometry.noteH * 4.5));
    const leftColor = laneNoteColor(leftEntry.note, appearance);
    const rightColor = laneNoteColor(rightEntry.note, appearance);

    const bandGrad = ctx.createLinearGradient(leftEntry.x, y, rightEntry.x, y);
    bandGrad.addColorStop(0, rgba(leftColor, light ? 0.34 : 0.42 + proximity * 0.24));
    bandGrad.addColorStop(0.5, rgba(mix(leftColor, rightColor, 0.5), light ? 0.24 : 0.34 + proximity * 0.24));
    bandGrad.addColorStop(1, rgba(rightColor, light ? 0.34 : 0.42 + proximity * 0.24));
    ctx.strokeStyle = bandGrad;
    ctx.lineWidth = Math.max(3, geometry.noteH * 0.24);
    ctx.beginPath();
    ctx.moveTo(leftEntry.x, y);
    ctx.lineTo(rightEntry.x, y);
    ctx.stroke();

    const coreGrad = ctx.createLinearGradient(leftEntry.x, y, rightEntry.x, y);
    coreGrad.addColorStop(0, rgba(light ? leftColor : '#ffffff', light ? 0.55 : 0.58 + proximity * 0.28));
    coreGrad.addColorStop(0.5, rgba(light ? appearance.accent : '#ffffff', light ? 0.7 : 0.8 + proximity * 0.18));
    coreGrad.addColorStop(1, rgba(light ? rightColor : '#ffffff', light ? 0.55 : 0.58 + proximity * 0.28));
    ctx.strokeStyle = coreGrad;
    ctx.lineWidth = Math.max(1, geometry.unit * (1.8 + proximity * 0.8));
    ctx.beginPath();
    ctx.moveTo(leftEntry.x, y);
    ctx.lineTo(rightEntry.x, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBendTail(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  note: LaneNote,
  visible: VisibleNote,
  color: string,
  frame: LaneFrame,
  isLight: boolean,
): void {
  const bendPoints = note.bendPoints;
  if (!bendPoints || bendPoints.length < 2) return;
  const horizontal = geometry.orientation === 'horizontal';
  const span = horizontal ? visible.endX - visible.x : visible.y - visible.endY;
  if (span < geometry.unit * 4) return;

  const activeHold = visible.hit && frame.clockMs <= note.endTimeMs + 20;
  const baseAlpha = clamp01(Math.max(appearance.tailOpacity, 0.56)) * (activeHold ? 1.18 : (visible.hit ? 0.48 : 1));
  const steps = clamp(Math.ceil(span / Math.max(4, geometry.unit * 9)), 14, 44);
  const samples: Array<{ x: number; y: number; val: number; dist: number }> = [];
  let maxVal = 0;
  let peakIndex = 0;
  let totalDist = 0;

  for (let s = 0; s <= steps; s += 1) {
    const u = s / steps;
    const val = sampleBendValue(bendPoints, u);
    const offset = bendDeflectionPx(val, geometry, appearance);
    const x = horizontal ? visible.x + u * span : visible.x + offset;
    const y = horizontal ? visible.y + offset : visible.y - u * span;
    if (s > 0) {
      totalDist += Math.hypot(x - samples[s - 1].x, y - samples[s - 1].y);
    }
    samples.push({ x, y, val, dist: totalDist });
    if (val > maxVal + 0.02) {
      maxVal = val;
      peakIndex = s;
    }
  }
  if (maxVal <= 0.05 || samples.length < 2) return;

  // Keep chromatic saturation high: transition from note color through luminous white-tint to vivid gold accent.
  const brightColor = mixHex(color, '#ffffff', isLight ? 0.12 : 0.42);
  const accentGold = isLight ? mixHex(color, '#c86a1e', 0.45) : '#ffd166';
  const thickness = Math.max(
    4,
    (horizontal ? geometry.noteH : geometry.noteW) * Math.max(0.32, appearance.tailWidth * 0.54),
  );
  const startPt = samples[0];
  const endPt = samples[samples.length - 1];
  const traceCurve = () => {
    ctx.beginPath();
    ctx.moveTo(samples[0].x, samples[0].y);
    for (let i = 1; i < samples.length; i += 1) {
      ctx.lineTo(samples[i].x, samples[i].y);
    }
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pre-bend lead-in bracket: connects the resting note head to an initially raised pitch.
  if (startPt.val > 0.25) {
    const preGrad = ctx.createLinearGradient(visible.x, visible.y, startPt.x, startPt.y);
    preGrad.addColorStop(0, rgba(color, Math.min(0.9, baseAlpha * 0.75)));
    preGrad.addColorStop(1, rgba(accentGold, Math.min(0.95, baseAlpha * 0.95)));
    ctx.strokeStyle = preGrad;
    ctx.lineWidth = Math.max(2, thickness * 0.45);
    ctx.setLineDash([geometry.unit * 5, geometry.unit * 3.5]);
    ctx.beginPath();
    ctx.moveTo(visible.x, visible.y);
    ctx.lineTo(startPt.x, startPt.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 1. Wide luminous tension aura.
  const auraGrad = ctx.createLinearGradient(startPt.x, startPt.y, endPt.x, endPt.y);
  auraGrad.addColorStop(0, rgba(color, Math.min(0.46, baseAlpha * (activeHold ? 0.42 : 0.26))));
  auraGrad.addColorStop(0.6, rgba(color, Math.min(0.52, baseAlpha * (activeHold ? 0.46 : 0.3))));
  auraGrad.addColorStop(1, rgba(accentGold, Math.min(0.42, baseAlpha * (activeHold ? 0.4 : 0.24))));
  ctx.strokeStyle = auraGrad;
  ctx.lineWidth = thickness * (activeHold ? 2.45 : 1.95);
  traceCurve();
  ctx.stroke();

  // 2. Sculpted pitch-bend ribbon body (vivid note color -> bright incandescent crest -> warm gold tip).
  const bodyGrad = ctx.createLinearGradient(startPt.x, startPt.y, endPt.x, endPt.y);
  bodyGrad.addColorStop(0, rgba(color, Math.min(0.96, baseAlpha * 0.92)));
  bodyGrad.addColorStop(0.58, rgba(brightColor, Math.min(0.96, baseAlpha * 0.94)));
  bodyGrad.addColorStop(1, rgba(accentGold, Math.min(0.95, baseAlpha * 0.88)));
  ctx.strokeStyle = bodyGrad;
  ctx.lineWidth = thickness;
  traceCurve();
  ctx.stroke();

  // 3. Incandescent inner filament running down the curve spine.
  const coreGrad = ctx.createLinearGradient(startPt.x, startPt.y, endPt.x, endPt.y);
  coreGrad.addColorStop(0, rgba('#ffffff', Math.min(0.92, baseAlpha * (activeHold ? 0.92 : 0.72))));
  coreGrad.addColorStop(0.7, rgba('#ffffff', Math.min(0.96, baseAlpha * (activeHold ? 0.96 : 0.82))));
  coreGrad.addColorStop(1, rgba('#fff3cc', Math.min(0.78, baseAlpha * 0.55)));
  ctx.strokeStyle = coreGrad;
  ctx.lineWidth = Math.max(1.3, thickness * (activeHold ? 0.3 : 0.22));
  traceCurve();
  ctx.stroke();

  // 4. Flowing directional tension chevrons along the curved ribbon.
  const chevronSpacing = Math.max(geometry.unit * 26, geometry.gap * 0.42);
  if (totalDist > chevronSpacing * 0.8) {
    const flowSpeed = activeHold ? 0.068 : 0.024;
    const phase = ((frame.clockMs * flowSpeed) % chevronSpacing + chevronSpacing) % chevronSpacing;
    const chevSize = Math.max(3.2, thickness * 0.52);
    ctx.strokeStyle = rgba('#ffffff', Math.min(0.9, baseAlpha * (activeHold ? 0.88 : 0.68)));
    ctx.lineWidth = Math.max(1.1, geometry.unit * 1.5);
    let targetDist = phase + chevronSpacing * 0.45;
    for (let i = 1; i < samples.length && targetDist < totalDist - chevSize * 1.5; i += 1) {
      const a = samples[i - 1];
      const b = samples[i];
      while (targetDist <= b.dist && targetDist < totalDist - chevSize * 1.5) {
        const segLen = Math.max(1e-4, b.dist - a.dist);
        const f = clamp01((targetDist - a.dist) / segLen);
        const cx = a.x + (b.x - a.x) * f;
        const cy = a.y + (b.y - a.y) * f;
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const tipX = cx + cosA * chevSize * 0.45;
        const tipY = cy + sinA * chevSize * 0.45;
        const backX = cx - cosA * chevSize * 0.55;
        const backY = cy - sinA * chevSize * 0.55;
        const perpX = -sinA * chevSize * 0.65;
        const perpY = cosA * chevSize * 0.65;
        ctx.beginPath();
        ctx.moveTo(backX + perpX, backY + perpY);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(backX - perpX, backY - perpY);
        ctx.stroke();
        targetDist += chevronSpacing;
      }
    }
  }

  // 5. Sleek pointed arrowhead at the bend termination.
  const prevPt = samples[samples.length - 2];
  const endAngle = Math.atan2(endPt.y - prevPt.y, endPt.x - prevPt.x);
  const arrowLen = Math.max(6, thickness * 1.05);
  ctx.fillStyle = rgba(mixHex(accentGold, '#ffffff', 0.35), Math.min(0.96, baseAlpha * 0.96));
  ctx.beginPath();
  ctx.moveTo(endPt.x + Math.cos(endAngle) * arrowLen * 0.5, endPt.y + Math.sin(endAngle) * arrowLen * 0.5);
  ctx.lineTo(endPt.x - Math.cos(endAngle - 0.55) * arrowLen, endPt.y - Math.sin(endAngle - 0.55) * arrowLen);
  ctx.lineTo(endPt.x - Math.cos(endAngle) * arrowLen * 0.35, endPt.y - Math.sin(endAngle) * arrowLen * 0.35);
  ctx.lineTo(endPt.x - Math.cos(endAngle + 0.55) * arrowLen, endPt.y - Math.sin(endAngle + 0.55) * arrowLen);
  ctx.closePath();
  ctx.fill();

  // 6. Crisp pitch height badge near the curve apex while approaching (hands off cleanly to active pill on hit).
  const peak = samples[peakIndex];
  const peakVisible = !activeHold && (horizontal ? peak.x > geometry.hitX + geometry.unit * 12 : peak.y < geometry.hitY - geometry.unit * 12);
  const label = formatBendLabel(maxVal);
  if (label && peakVisible) {
    const dir = bendDirection(geometry, appearance);
    const badgeSize = Math.max(9, geometry.unit * 11.5);
    ctx.font = `800 ${badgeSize.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW = ctx.measureText(label).width;
    const padX = badgeSize * 0.45;
    const pillW = Math.max(badgeSize * 1.5, textW + padX * 2);
    const pillH = badgeSize * 1.38;
    const bx = horizontal ? peak.x : peak.x + dir * (thickness * 0.75 + pillW * 0.52);
    const by = horizontal ? peak.y + dir * (thickness * 0.75 + pillH * 0.58) : peak.y;
    const clampedBx = clamp(bx, pillW * 0.55 + geometry.unit * 4, geometry.width - pillW * 0.55 - geometry.unit * 4);
    const clampedBy = clamp(by, pillH * 0.55 + geometry.unit * 4, geometry.height - pillH * 0.55 - geometry.unit * 4);
    roundRectPath(ctx, clampedBx - pillW / 2, clampedBy - pillH / 2, pillW, pillH, pillH * 0.44);
    ctx.fillStyle = isLight ? 'rgba(244, 239, 230, 0.88)' : 'rgba(6, 11, 20, 0.8)';
    ctx.fill();
    ctx.strokeStyle = rgba(accentGold, 0.78);
    ctx.lineWidth = Math.max(0.8, geometry.unit * 1.15);
    ctx.stroke();
    ctx.fillStyle = isLight ? mixHex(color, '#241b10', 0.35) : '#fff1c7';
    ctx.fillText(label, clampedBx, clampedBy + geometry.unit * 0.4);
  }

  ctx.restore();
}

function drawTail(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  note: LaneNote,
  visible: VisibleNote,
  color: string,
  frame: LaneFrame,
  isLight: boolean,
): void {
  if (appearance.showBendEffects && note.bendPoints && note.bendPoints.length >= 2) {
    drawBendTail(ctx, geometry, appearance, note, visible, color, frame, isLight);
    return;
  }
  if (appearance.tailMode === 'off') return;
  const isLong = note.tieCount > 0 || note.endTick - note.tick >= TICKS_PER_QUARTER;
  if (appearance.tailMode === 'long' && !isLong) return;
  const horizontal = geometry.orientation === 'horizontal';
  const activeHold = visible.hit && frame.clockMs <= note.endTimeMs + 20;
  const alpha = clamp01(appearance.tailOpacity) * (activeHold ? 1.15 : (visible.hit ? 0.42 : 1));

  if (horizontal) {
    const leftEdge = visible.x;
    const rightEdge = visible.endX;
    if (rightEdge - leftEdge < geometry.noteW * 0.3) return;
    const thickness = Math.max(3, visible.note.chordSize > 3 ? geometry.noteH * appearance.tailWidth * 0.34 : geometry.noteH * appearance.tailWidth * 0.52);
    const y = visible.y - thickness / 2;
    ctx.save();
    const gradient = ctx.createLinearGradient(leftEdge - 4, 0, rightEdge, 0);
    gradient.addColorStop(0, rgba(color, Math.min(0.92, alpha * 0.85)));
    gradient.addColorStop(0.7, rgba(color, alpha * 0.45));
    gradient.addColorStop(1, rgba(color, alpha * 0.12));
    ctx.fillStyle = gradient;
    roundRectPath(ctx, leftEdge - 4, y, rightEdge - leftEdge + 4, thickness, thickness / 2);
    ctx.fill();

    const coreH = Math.max(1.2, thickness * (activeHold ? 0.28 : 0.18));
    const coreGrad = ctx.createLinearGradient(leftEdge, 0, rightEdge, 0);
    coreGrad.addColorStop(0, rgba('#ffffff', alpha * (activeHold ? 0.9 : 0.65)));
    coreGrad.addColorStop(0.65, rgba('#ffffff', alpha * (activeHold ? 0.7 : 0.42)));
    coreGrad.addColorStop(1, rgba('#ffffff', alpha * 0.08));
    ctx.fillStyle = coreGrad;
    ctx.fillRect(leftEdge, visible.y - coreH / 2, Math.max(0, rightEdge - leftEdge - thickness * 0.25), coreH);

    ctx.strokeStyle = rgba('#ffffff', Math.min(0.55, alpha * 0.34));
    ctx.lineWidth = Math.max(0.6, geometry.unit * 0.85);
    roundRectPath(ctx, leftEdge - 4, y, rightEdge - leftEdge + 4, thickness, thickness / 2);
    ctx.stroke();

    if (rightEdge > geometry.hitX && rightEdge < geometry.width + geometry.noteW) {
      const capR = Math.max(2.5, thickness * 0.36);
      ctx.fillStyle = rgba(mix(color, '#ffffff', 0.45), Math.min(0.9, alpha * 0.9));
      diamondPath(ctx, rightEdge - capR * 0.3, visible.y, capR * 1.4, capR * 2);
      ctx.fill();
    }

    if (activeHold && rightEdge > geometry.hitX) {
      const holdGlow = noteGlow(color);
      if (holdGlow) {
        const pulse = 0.85 + Math.sin(frame.clockMs * 0.025) * 0.15;
        const r = thickness * (2.6 * pulse);
        ctx.globalAlpha = 0.55 * clamp01(appearance.tailOpacity + 0.3);
        ctx.drawImage(holdGlow, geometry.hitX - r / 2, visible.y - r / 2, r, r);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
    return;
  }

  const top = visible.endY;
  const bottom = visible.y;
  if (bottom - top < geometry.noteH * 0.3) return;
  const width = Math.max(3, visible.note.chordSize > 3 ? geometry.noteW * appearance.tailWidth * 0.34 : geometry.noteW * appearance.tailWidth * 0.52);
  const x = visible.x - width / 2;
  ctx.save();
  const gradient = ctx.createLinearGradient(0, top, 0, bottom + 4);
  gradient.addColorStop(0, rgba(color, alpha * 0.12));
  gradient.addColorStop(0.3, rgba(color, alpha * 0.45));
  gradient.addColorStop(1, rgba(color, Math.min(0.92, alpha * 0.85)));
  ctx.fillStyle = gradient;
  roundRectPath(ctx, x, top, width, bottom - top + 4, width / 2);
  ctx.fill();

  const coreW = Math.max(1.2, width * (activeHold ? 0.28 : 0.18));
  const coreGrad = ctx.createLinearGradient(0, top, 0, bottom);
  coreGrad.addColorStop(0, rgba('#ffffff', alpha * 0.08));
  coreGrad.addColorStop(0.35, rgba('#ffffff', alpha * (activeHold ? 0.7 : 0.42)));
  coreGrad.addColorStop(1, rgba('#ffffff', alpha * (activeHold ? 0.9 : 0.65)));
  ctx.fillStyle = coreGrad;
  ctx.fillRect(visible.x - coreW / 2, top + width * 0.35, coreW, Math.max(0, bottom - top - width * 0.2));

  ctx.strokeStyle = rgba('#ffffff', Math.min(0.55, alpha * 0.34));
  ctx.lineWidth = Math.max(0.6, geometry.unit * 0.85);
  roundRectPath(ctx, x, top, width, bottom - top + 4, width / 2);
  ctx.stroke();

  if (top > -geometry.noteH && top < geometry.hitY) {
    const capR = Math.max(2.5, width * 0.36);
    ctx.fillStyle = rgba(mix(color, '#ffffff', 0.45), Math.min(0.9, alpha * 0.9));
    diamondPath(ctx, visible.x, top + capR * 0.3, capR * 2, capR * 1.4);
    ctx.fill();
  }

  if (activeHold && top < geometry.hitY) {
    const holdGlow = noteGlow(color);
    if (holdGlow) {
      const pulse = 0.85 + Math.sin(frame.clockMs * 0.025) * 0.15;
      const r = width * (2.6 * pulse);
      ctx.globalAlpha = 0.55 * clamp01(appearance.tailOpacity + 0.3);
      ctx.drawImage(holdGlow, visible.x - r / 2, geometry.hitY - r / 2, r, r);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

function techniqueBadge(note: LaneNote): { label: string; color: string } | null {
  for (const tag of note.tags) {
    const label = TECHNIQUE_LABEL[tag];
    if (label && NOTE_COLORS[tag]) return { label, color: NOTE_COLORS[tag] };
  }
  return null;
}

function drawNoteHead(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  note: LaneNote,
  visible: VisibleNote,
  color: string,
  isLight: boolean,
  merged = false,
): void {
  const harmonic = note.tags.includes('harmonic');
  const shape = resolvedNoteShape(note, appearance);
  const h = geometry.noteH * (shape === 'diamond' ? 1.14 : 1);
  const baseW = geometry.noteW;
  ctx.save();
  let fontSize = geometry.fontSize;
  let textWidth = 0;
  const textOnly = shape === 'text';
  const padX = shape === 'diamond' ? h * 0.9 : h * 0.52;
  let w = baseW;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    ctx.font = `900 ${fontSize.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    textWidth = ctx.measureText(note.text).width;
    w = textOnly
      ? Math.max(baseW * 0.6, textWidth + h * 0.55)
      : shape === 'circle'
        ? h
        : clamp(textWidth + padX, baseW * (shape === 'diamond' ? 1.1 : 1), geometry.gap * 0.98);
    const fits = textOnly
      || (shape === 'circle' ? textWidth <= h * 0.72 : textWidth + padX <= geometry.gap * 0.98);
    if (fits) break;
    fontSize *= 0.86;
  }
  const horizontal = geometry.orientation === 'horizontal';
  ctx.font = `900 ${fontSize.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
  const x = visible.x - w / 2;
  const y = visible.y - h / 2;
  const proximity = horizontal
    ? clamp01(1 - (visible.x - geometry.hitX) / Math.max(1, w * 4.5))
    : clamp01(1 - (geometry.hitY - visible.y) / Math.max(1, h * 4.5));
  const radius = shape === 'circle'
    ? Math.min(w, h) / 2
    : shape === 'square'
      ? Math.min(w, h) * 0.12
      : Math.min(w, h) * appearance.noteRadius;
  const textColor = appearance.noteAutoText
    ? (luminance(color) > 0.58 ? '#081018' : '#ffffff')
    : appearance.noteTextColor;

  if (merged) {
    // The group body already supplies the shape and border; draw only the
    // fret number so several close notes read as one continuous capsule.
    ctx.fillStyle = textColor;
    ctx.shadowColor = rgba('#000000', isLight ? 0.22 : 0.5);
    ctx.shadowBlur = geometry.unit * 3;
    ctx.fillText(note.text, visible.x, visible.y + h * 0.02);
    ctx.shadowBlur = 0;
    ctx.restore();
    return;
  }

  if (textOnly) {
    // Digits only: a soft halo keeps them legible over any background.
    const glow = noteGlow(color);
    if (glow && appearance.noteGlow > 0.02) {
      const radiusPx = Math.max(w, h) * (1.1 + appearance.noteGlow * 1.6 + proximity * 0.5);
      ctx.globalAlpha = 0.34 + appearance.noteGlow * 0.4 + proximity * 0.25;
      ctx.drawImage(glow, visible.x - radiusPx / 2, visible.y - radiusPx / 2, radiusPx, radiusPx);
      ctx.globalAlpha = 1;
    }
    ctx.shadowColor = rgba(color, 0.9);
    ctx.shadowBlur = geometry.unit * (6 + appearance.noteGlow * 18 + proximity * 12);
    ctx.fillStyle = color;
    ctx.fillText(note.text, visible.x, visible.y + geometry.unit * 0.5);
    ctx.shadowBlur = 0;
  } else {
    const isDead = note.tags.includes('dead');
    const isPalmMute = note.tags.includes('palmMute');
    const isAccent = note.tags.includes('accent');
    const fillColor = isDead ? mix(color, isLight ? '#5a5246' : '#263242', 0.45) : color;

    const glow = noteGlow(fillColor);
    if (glow && appearance.noteGlow > 0.02) {
      const radiusPx = Math.max(w, h) * (1.2 + appearance.noteGlow * 1.48 + proximity * 0.68);
      // Slight wake offset trailing behind motion direction (upward in vertical, rightward in horizontal).
      const wakeX = horizontal ? w * (0.12 + proximity * 0.06) : 0;
      const wakeY = horizontal ? 0 : -h * (0.12 + proximity * 0.06);
      ctx.globalAlpha = (isDead ? 0.14 : 0.22) + appearance.noteGlow * 0.34 + proximity * 0.28;
      ctx.drawImage(glow, visible.x - radiusPx / 2 + wakeX, visible.y - radiusPx / 2 + wakeY, radiusPx, radiusPx);
      ctx.globalAlpha = 1;
    }

    const defineShapePath = () => {
      if (shape === 'circle') {
        ctx.beginPath();
        ctx.arc(visible.x, visible.y, Math.min(w, h) / 2, 0, Math.PI * 2);
      } else if (shape === 'diamond') {
        diamondPath(ctx, visible.x, visible.y, w, h);
      } else {
        roundRectPath(ctx, x, y, w, h, radius);
      }
    };

    // Subtle dark outer separation rim keeps fast passages razor crisp.
    defineShapePath();
    ctx.strokeStyle = isLight ? 'rgba(36, 27, 16, 0.22)' : 'rgba(2, 5, 11, 0.58)';
    ctx.lineWidth = Math.max(1.4, geometry.unit * 2.8);
    ctx.stroke();

    // Jewel-toned 3-stop body gradient.
    const gradient = ctx.createLinearGradient(0, y, 0, y + h);
    gradient.addColorStop(0, mix(fillColor, '#ffffff', isDead ? 0.14 : 0.36));
    gradient.addColorStop(0.48, fillColor);
    gradient.addColorStop(1, mix(fillColor, '#000000', isLight ? 0.1 : 0.26));
    ctx.fillStyle = gradient;
    defineShapePath();
    ctx.fill();

    // Sculpted glass specular highlight + leading-edge bounce light clipped inside the gem.
    ctx.save();
    defineShapePath();
    ctx.clip();
    const sheen = ctx.createLinearGradient(0, y, 0, y + h * 0.54);
    sheen.addColorStop(0, `rgba(255,255,255,${(isDead ? 0.14 : 0.36 + proximity * 0.14).toFixed(3)})`);
    sheen.addColorStop(0.7, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.ellipse(visible.x, y + h * 0.08, w * 0.62, h * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();

    if (proximity > 0.06) {
      if (horizontal) {
        const bounce = ctx.createLinearGradient(x, 0, x + w * 0.35, 0);
        bounce.addColorStop(0, `rgba(255,255,255,${(proximity * 0.36).toFixed(3)})`);
        bounce.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = bounce;
        ctx.fillRect(x, y, w * 0.35, h);
      } else {
        const bounce = ctx.createLinearGradient(0, y + h * 0.65, 0, y + h);
        bounce.addColorStop(0, 'rgba(255,255,255,0)');
        bounce.addColorStop(1, `rgba(255,255,255,${(proximity * 0.36).toFixed(3)})`);
        ctx.fillStyle = bounce;
        ctx.fillRect(x, y + h * 0.65, w, h * 0.35);
      }
    }

    // Subtle brushed side notches identify palm-muted chugs without text clutter.
    if (isPalmMute && shape !== 'diamond') {
      const notchW = Math.max(2, w * 0.09);
      const notchH = h * 0.42;
      ctx.fillStyle = isLight ? 'rgba(36,27,16,0.28)' : 'rgba(4,8,16,0.42)';
      ctx.fillRect(x, visible.y - notchH / 2, notchW, notchH);
      ctx.fillRect(x + w - notchW, visible.y - notchH / 2, notchW, notchH);
    }
    ctx.restore();

    if (appearance.noteBorder > 0.01) {
      defineShapePath();
      ctx.strokeStyle = `rgba(255,255,255,${(0.26 + appearance.noteBorder * 0.48 + (isAccent ? 0.2 : 0)).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, geometry.unit * (isAccent ? 1.8 : 1.35));
      ctx.stroke();
    }
    if (shape === 'diamond') {
      diamondPath(ctx, visible.x, visible.y, w * 0.64, h * 0.64);
      ctx.strokeStyle = `rgba(255,255,255,${(0.32 + proximity * 0.24).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.7, geometry.unit * 1.15);
      ctx.stroke();
      if (harmonic) {
        const glint = Math.max(2, geometry.unit * 3.2);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        diamondPath(ctx, visible.x, visible.y - h * 0.48, glint * 1.4, glint * 2.2);
        ctx.fill();
        diamondPath(ctx, visible.x, visible.y + h * 0.48, glint * 1.4, glint * 2.2);
        ctx.fill();
      }
    }
    ctx.fillStyle = isDead ? (isLight ? '#241b10' : 'rgba(235, 244, 255, 0.88)') : textColor;
    ctx.shadowColor = rgba('#000000', isLight ? 0.16 : 0.42);
    ctx.shadowBlur = geometry.unit * 2.6;
    ctx.fillText(note.text, visible.x, visible.y + h * 0.02);
    ctx.shadowBlur = 0;
  }

  if (appearance.showTechniqueTags) {
    const badge = techniqueBadge(note);
    if (badge) {
      const size = Math.max(8, geometry.unit * 10);
      ctx.font = `800 ${size.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const badgeW = Math.max(size * 1.6, ctx.measureText(badge.label).width + size * 0.8);
      const badgeH = size * 1.4;
      const bx = visible.x + w / 2 - size * 0.15;
      const by = y - size * 0.82;
      ctx.fillStyle = rgba('#04070d', 0.72);
      roundRectPath(ctx, bx - badgeW / 2, by - badgeH / 2, badgeW, badgeH, size * 0.45);
      ctx.fill();
      ctx.strokeStyle = rgba(badge.color, 0.45);
      ctx.lineWidth = Math.max(0.6, geometry.unit * 0.8);
      ctx.stroke();
      ctx.fillStyle = badge.color;
      ctx.fillText(badge.label, bx, by);
    }
  }

  // Proximity ring: a subtle "about to hit" cue.
  if (proximity > 0.05 && shape !== 'text') {
    ctx.strokeStyle = rgba(color, 0.18 + proximity * 0.36);
    ctx.lineWidth = Math.max(0.8, geometry.unit * 1.2);
    if (shape === 'circle') {
      ctx.beginPath();
      ctx.arc(visible.x, visible.y, Math.min(w, h) / 2 + geometry.unit * (3 + proximity * 4), 0, Math.PI * 2);
    } else if (shape === 'diamond') {
      diamondPath(ctx, visible.x, visible.y, w + geometry.unit * 2 * (3 + proximity * 4), h + geometry.unit * 2 * (3 + proximity * 4));
    } else {
      roundRectPath(ctx, x - geometry.unit * (3 + proximity * 4), y - geometry.unit * (3 + proximity * 4), w + geometry.unit * 2 * (3 + proximity * 4), h + geometry.unit * 2 * (3 + proximity * 4), radius + geometry.unit * 3);
    }
    ctx.stroke();
  }

  // Sleek directional bend wing hugging the bend-side edge of the note head.
  if (appearance.showBendEffects && note.bendPoints && note.bendPoints.length >= 2 && shape !== 'text') {
    const dir = bendDirection(geometry, appearance);
    const wingColor = isLight ? mixHex(color, '#c86a1e', 0.45) : '#ffd166';
    ctx.strokeStyle = rgba(wingColor, 0.92);
    ctx.lineWidth = Math.max(1.5, geometry.unit * 2.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (horizontal) {
      const wingY = visible.y + dir * (h * 0.58 + geometry.unit * 2.5);
      const wingW = w * 0.3;
      const tipY = wingY + dir * geometry.unit * 5.2;
      ctx.beginPath();
      ctx.moveTo(visible.x - wingW, wingY);
      ctx.lineTo(visible.x, tipY);
      ctx.lineTo(visible.x + wingW, wingY);
      ctx.stroke();
    } else {
      const wingX = visible.x + dir * (w * 0.56 + geometry.unit * 2.5);
      const wingH = h * 0.3;
      const tipX = wingX + dir * geometry.unit * 5.2;
      ctx.beginPath();
      ctx.moveTo(wingX, visible.y - wingH);
      ctx.lineTo(tipX, visible.y);
      ctx.lineTo(wingX, visible.y + wingH);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHitLine(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  energy: number,
  effects: HitEffects,
  effectClockMs: number,
  approaches: Array<StringApproach | null>,
  activeBends: Array<ActiveStringBend | null>,
): void {
  if (!appearance.showHitLine) return;
  const { hitX, hitY, left, right, top, bottom, gap, unit, stringXs, stringYs, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  const ext = gap * (0.3 + 1.2 * clamp01(appearance.hitLineExtension));
  const color = appearance.hitLineColor || appearance.accent;
  const glow = clamp01(appearance.hitLineGlow);
  const pulse = clamp01(energy);
  const light = isLightBackground(appearance);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (horizontal) {
    const y0 = top - ext;
    const y1 = bottom + ext;
    const x = hitX;

    // Soft vertically-feathered reflection spilling leftward behind the vertical judgement bar.
    if (appearance.backgroundMode !== 'black' && glow > 0.05) {
      const spillW = gap * 0.85;
      const spillHalfH = Math.max(1, (y1 - y0) * 0.5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - spillW, y0, spillW, y1 - y0);
      ctx.clip();
      ctx.translate(x, (y0 + y1) / 2);
      ctx.scale(spillW, spillHalfH);
      const floor = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      floor.addColorStop(0, rgba(color, (0.2 + pulse * 0.2) * glow));
      floor.addColorStop(0.55, rgba(color, (0.07 + pulse * 0.08) * glow));
      floor.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = floor;
      ctx.fillRect(-1, -1, 1, 2);
      ctx.restore();
    }

    const halo = ctx.createLinearGradient(0, y0, 0, y1);
    halo.addColorStop(0, rgba(color, 0));
    halo.addColorStop(0.12, rgba(color, 0.16 + pulse * 0.18));
    halo.addColorStop(0.5, rgba(color, 0.42 + pulse * 0.32));
    halo.addColorStop(0.88, rgba(color, 0.16 + pulse * 0.18));
    halo.addColorStop(1, rgba(color, 0));
    ctx.strokeStyle = halo;
    ctx.lineWidth = Math.max(2, appearance.hitLineWidth * unit * (5.2 + glow * 5.2 + pulse * 4.2));
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
    ctx.stroke();

    const core = ctx.createLinearGradient(0, y0, 0, y1);
    core.addColorStop(0, rgba(color, 0));
    core.addColorStop(0.08, rgba(color, 0.78));
    core.addColorStop(0.5, rgba(light ? color : '#ffffff', 0.94));
    core.addColorStop(0.92, rgba(color, 0.78));
    core.addColorStop(1, rgba(color, 0));
    ctx.strokeStyle = core;
    ctx.lineWidth = Math.max(1.2, appearance.hitLineWidth * unit * (0.95 + pulse * 0.28));
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
    ctx.stroke();

    for (let i = 0; i < stringYs.length; i += 1) {
      const sy = stringYs[i];
      const flash = effects.pointFlash(effectClockMs, x, sy, Math.max(4, gap * 0.45));
      const approach = approaches[i];
      const bendDim = activeBends[i] && Math.abs(activeBends[i]!.anchorOffsetPx) > 2 ? 0.38 : 1;
      const localEnergy = flash ? flash.energy : 0;
      const approachP = approach ? approach.proximity : 0;
      const nodeColor = flash ? flash.color : (approachP > 0.15 ? approach!.color : color);

      const frameR = Math.max(4.5, unit * (7.2 - approachP * 1.4 + localEnergy * 5.2));
      ctx.strokeStyle = rgba(nodeColor, (0.4 + approachP * 0.42 + localEnergy * 0.55) * bendDim);
      ctx.lineWidth = Math.max(1, unit * (1.35 + localEnergy * 1.1));
      diamondPath(ctx, x, sy, frameR * 2, frameR * 2);
      ctx.stroke();

      const coreR = Math.max(2, unit * (2.6 + approachP * 1.1 + localEnergy * 2.6));
      ctx.fillStyle = localEnergy > 0.05 && bendDim === 1
        ? '#ffffff'
        : rgba(mix(nodeColor, '#ffffff', light ? 0.1 : 0.45), (0.72 + approachP * 0.28) * bendDim);
      diamondPath(ctx, x, sy, coreR * 2, coreR * 2);
      ctx.fill();
    }

    const capW = gap * 0.2;
    const capH = Math.max(4, unit * 7);
    ctx.strokeStyle = rgba(color, 0.88);
    ctx.lineWidth = Math.max(1.2, appearance.hitLineWidth * unit * 0.78);
    ctx.beginPath();
    ctx.moveTo(x - capW, y0 + capH);
    ctx.lineTo(x, y0);
    ctx.lineTo(x + capW, y0 + capH);
    ctx.moveTo(x - capW, y1 - capH);
    ctx.lineTo(x, y1);
    ctx.lineTo(x + capW, y1 - capH);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const x0 = left - ext;
  const x1 = right + ext;
  const y = hitY;

  // Soft horizontally-feathered floor light reflection directly under the judgement bar.
  if (appearance.backgroundMode !== 'black' && glow > 0.05) {
    const spillH = gap * 0.72;
    const spillHalfW = Math.max(1, (x1 - x0) * 0.5);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y, x1 - x0, spillH);
    ctx.clip();
    ctx.translate((x0 + x1) / 2, y);
    ctx.scale(spillHalfW, spillH);
    const floor = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    floor.addColorStop(0, rgba(color, (0.2 + pulse * 0.2) * glow));
    floor.addColorStop(0.55, rgba(color, (0.07 + pulse * 0.08) * glow));
    floor.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = floor;
    ctx.fillRect(-1, 0, 2, 1);
    ctx.restore();
  }

  // Wide chromatic halo.
  const halo = ctx.createLinearGradient(x0, 0, x1, 0);
  halo.addColorStop(0, rgba(color, 0));
  halo.addColorStop(0.12, rgba(color, 0.16 + pulse * 0.18));
  halo.addColorStop(0.5, rgba(color, 0.42 + pulse * 0.32));
  halo.addColorStop(0.88, rgba(color, 0.16 + pulse * 0.18));
  halo.addColorStop(1, rgba(color, 0));
  ctx.strokeStyle = halo;
  ctx.lineWidth = Math.max(2, appearance.hitLineWidth * unit * (5.2 + glow * 5.2 + pulse * 4.2));
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();

  // Razor-sharp luminous core.
  const core = ctx.createLinearGradient(x0, 0, x1, 0);
  core.addColorStop(0, rgba(color, 0));
  core.addColorStop(0.08, rgba(color, 0.78));
  core.addColorStop(0.5, rgba(light ? color : '#ffffff', 0.94));
  core.addColorStop(0.92, rgba(color, 0.78));
  core.addColorStop(1, rgba(color, 0));
  ctx.strokeStyle = core;
  ctx.lineWidth = Math.max(1.2, appearance.hitLineWidth * unit * (0.95 + pulse * 0.28));
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();

  // Precision geometric receptor targets at every string crossing.
  for (let i = 0; i < stringXs.length; i += 1) {
    const sx = stringXs[i];
    const flash = effects.pointFlash(effectClockMs, sx, y, Math.max(4, gap * 0.45));
    const approach = approaches[i];
    const bendDim = activeBends[i] && Math.abs(activeBends[i]!.anchorOffsetPx) > 2 ? 0.38 : 1;
    const localEnergy = flash ? flash.energy : 0;
    const approachP = approach ? approach.proximity : 0;
    const nodeColor = flash ? flash.color : (approachP > 0.15 ? approach!.color : color);

    const frameR = Math.max(4.5, unit * (7.2 - approachP * 1.4 + localEnergy * 5.2));
    ctx.strokeStyle = rgba(nodeColor, (0.4 + approachP * 0.42 + localEnergy * 0.55) * bendDim);
    ctx.lineWidth = Math.max(1, unit * (1.35 + localEnergy * 1.1));
    diamondPath(ctx, sx, y, frameR * 2, frameR * 2);
    ctx.stroke();

    const coreR = Math.max(2, unit * (2.6 + approachP * 1.1 + localEnergy * 2.6));
    ctx.fillStyle = localEnergy > 0.05 && bendDim === 1
      ? '#ffffff'
      : rgba(mix(nodeColor, '#ffffff', light ? 0.1 : 0.45), (0.72 + approachP * 0.28) * bendDim);
    diamondPath(ctx, sx, y, coreR * 2, coreR * 2);
    ctx.fill();
  }

  // Architectural angled chevron end caps.
  const capH = gap * 0.2;
  const capW = Math.max(4, unit * 7);
  ctx.strokeStyle = rgba(color, 0.88);
  ctx.lineWidth = Math.max(1.2, appearance.hitLineWidth * unit * 0.78);
  ctx.beginPath();
  ctx.moveTo(x0 + capW, y - capH);
  ctx.lineTo(x0, y);
  ctx.lineTo(x0 + capW, y + capH);
  ctx.moveTo(x1 - capW, y - capH);
  ctx.lineTo(x1, y);
  ctx.lineTo(x1 - capW, y + capH);
  ctx.stroke();
  ctx.restore();
}

/**
 * Live bend overlay on the judgement line: taut displacement rail from the
 * resting string crossing to the bent anchor, a riding diamond receptor,
 * deterministic pitch-tension sparks, and a compact floating pitch indicator.
 */
function drawActiveBendEffects(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  frame: LaneFrame,
  activeBends: Array<ActiveStringBend | null>,
  light: boolean,
): void {
  if (!appearance.showBendEffects) return;
  const { stringXs, stringYs, hitX, hitY, gap, unit, width, height, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  const count = horizontal ? stringYs.length : stringXs.length;
  const showSparks = appearance.hitEffect !== 'none' && appearance.effectIntensity > 0.02;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < count; i += 1) {
    const bend = activeBends[i];
    if (!bend) continue;
    const dist = Math.abs(bend.anchorOffsetPx);
    if (!bend.active && dist < 1.2) continue;

    const hotColor = light ? mixHex(bend.color, '#c86a1e', 0.45) : '#ffd166';
    const pulse = 0.88 + Math.sin(frame.clockMs * 0.032 + i * 1.3) * 0.12;
    const x0 = horizontal ? hitX : stringXs[i];
    const y0 = horizontal ? stringYs[i] : hitY;
    const x1 = horizontal ? hitX : x0 + bend.anchorOffsetPx;
    const y1 = horizontal ? y0 + bend.anchorOffsetPx : hitY;

    // 1. Taut tension rail connecting resting string crossing to displaced bend anchor.
    if (dist > 2) {
      const railGrad = ctx.createLinearGradient(x0, y0, x1, y1);
      railGrad.addColorStop(0, rgba(bend.color, 0.28 + bend.tension * 0.22));
      railGrad.addColorStop(1, rgba(hotColor, 0.72 + bend.tension * 0.26));
      ctx.strokeStyle = railGrad;
      ctx.lineWidth = Math.max(3, unit * (5.2 + bend.tension * 4));
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      ctx.strokeStyle = rgba('#ffffff', 0.65 + bend.tension * 0.32);
      ctx.lineWidth = Math.max(1.1, unit * 1.8);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      // Graduation ticks along the stretched span.
      const tickStep = Math.max(unit * 12, gap * 0.22);
      const tickCount = Math.floor(dist / tickStep);
      const sign = bend.anchorOffsetPx >= 0 ? 1 : -1;
      const tickHalf = Math.max(2.5, unit * (3.2 + bend.tension * 2));
      ctx.strokeStyle = rgba(hotColor, 0.65);
      ctx.lineWidth = Math.max(0.8, unit * 1.1);
      for (let t = 1; t <= tickCount; t += 1) {
        const d = t * tickStep * sign;
        ctx.beginPath();
        if (horizontal) {
          ctx.moveTo(x0 - tickHalf, y0 + d);
          ctx.lineTo(x0 + tickHalf, y0 + d);
        } else {
          ctx.moveTo(x0 + d, y0 - tickHalf);
          ctx.lineTo(x0 + d, y0 + tickHalf);
        }
        ctx.stroke();
      }
    }

    // 2. Riding bend receptor halo & double diamond reticle.
    const glow = noteGlow(hotColor);
    if (glow) {
      const haloR = Math.max(18, unit * (44 + bend.tension * 34) * pulse);
      ctx.globalAlpha = (light ? 0.38 : 0.62) * (0.35 + bend.tension * 0.65);
      ctx.drawImage(glow, x1 - haloR / 2, y1 - haloR / 2, haloR, haloR);
      ctx.globalAlpha = 1;
    }

    const outerR = Math.max(6, unit * (8.5 + bend.tension * 5.8) * pulse);
    ctx.strokeStyle = rgba(hotColor, 0.72 + bend.tension * 0.28);
    ctx.lineWidth = Math.max(1.2, unit * (1.8 + bend.tension * 1.1));
    diamondPath(ctx, x1, y1, outerR * 2, outerR * 2);
    ctx.stroke();

    // Subtle counter-rotated square ring for mechanical tension feel.
    const sqR = outerR * 0.64;
    ctx.strokeStyle = rgba('#ffffff', 0.45 + bend.tension * 0.4);
    ctx.lineWidth = Math.max(0.8, unit * 1.15);
    ctx.strokeRect(x1 - sqR, y1 - sqR, sqR * 2, sqR * 2);

    const coreR = Math.max(2.8, unit * (3.4 + bend.tension * 2.8));
    ctx.fillStyle = '#ffffff';
    diamondPath(ctx, x1, y1, coreR * 2, coreR * 2);
    ctx.fill();

    // 3. Deterministic tension sparks streaming off the taut string (identical in preview & export).
    if (showSparks && bend.active && bend.tension > 0.08) {
      const intensity = clamp01(appearance.effectIntensity) * bend.tension;
      const dir = bend.anchorOffsetPx >= 0 ? 1 : -1;
      const sparkCount = 9;
      for (let k = 0; k < sparkCount; k += 1) {
        const seed = (bend.note.id * 19 + k * 73 + i * 31) % 997;
        const period = 300 + (seed % 5) * 65;
        const age = (((frame.clockMs + seed * 17) % period) + period) % period / period;
        const life = Math.pow(1 - age, 1.25);
        if (life < 0.04) continue;
        const spread = (((seed % 21) / 10) - 1) * 1.05;
        const travel = (unit * (16 + 44 * intensity)) * Math.pow(age, 0.68);
        const drift = spread * unit * (22 + 28 * age);
        const sx = horizontal ? x1 + drift : x1 + dir * travel;
        const sy = horizontal ? y1 + dir * travel : y1 + drift;
        const len = Math.max(3, unit * (9 + 12 * intensity) * life);
        const sparkColor = k % 3 === 0 ? '#ffffff' : (k % 3 === 1 ? hotColor : bend.color);
        ctx.strokeStyle = rgba(sparkColor, Math.min(0.96, life * (0.65 + intensity * 0.35)));
        ctx.lineWidth = Math.max(1.2, unit * (1.5 + life * 1.3));
        ctx.beginPath();
        if (horizontal) {
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - spread * len * 0.35, sy - dir * len);
        } else {
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - dir * len, sy - spread * len * 0.35);
        }
        ctx.stroke();
      }
    }

    // 4. Compact floating live pitch pill on the past side of the judgement line.
    if (bend.active && bend.liveValue > 0.35) {
      const label = formatBendLabel(bend.maxValue);
      if (label) {
        const text = `↑ ${label}`;
        const fade = clamp01((bend.liveValue - 0.25) / 0.8);
        const fontSize = Math.max(9.5, unit * 11.5);
        ctx.font = `800 ${fontSize.toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const pillW = ctx.measureText(text).width + fontSize * 1.1;
        const pillH = fontSize * 1.48;
        const px = horizontal
          ? clamp(x1 - outerR - pillW * 0.5 - unit * 6, pillW * 0.55 + unit * 6, width - pillW * 0.55 - unit * 6)
          : clamp(x1, pillW * 0.55 + unit * 6, width - pillW * 0.55 - unit * 6);
        const py = horizontal
          ? clamp(y1, pillH * 0.55 + unit * 6, height - pillH * 0.55 - unit * 6)
          : clamp(y1 + outerR + pillH * 0.55 + unit * 6, pillH * 0.55 + unit * 6, height - pillH * 0.55 - unit * 6);
        ctx.globalAlpha = fade;
        roundRectPath(ctx, px - pillW / 2, py - pillH / 2, pillW, pillH, pillH * 0.45);
        ctx.fillStyle = light ? 'rgba(244, 239, 230, 0.92)' : 'rgba(6, 11, 20, 0.84)';
        ctx.fill();
        ctx.strokeStyle = rgba(hotColor, 0.88);
        ctx.lineWidth = Math.max(0.9, unit * 1.25);
        ctx.stroke();
        ctx.fillStyle = light ? mixHex(bend.color, '#241b10', 0.3) : mixHex(hotColor, '#ffffff', 0.35);
        ctx.fillText(text, px, py + unit * 0.4);
        ctx.globalAlpha = 1;
      }
    }
  }
  ctx.restore();
}

function drawStringLegend(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  track: TrackScore,
  isLight: boolean,
): void {
  if (!appearance.showStringLabels && !appearance.showStringNumbers) return;
  const { stringXs, stringYs, hitX, hitY, gap, unit, width, height, orientation } = geometry;
  const horizontal = orientation === 'horizontal';
  const labels = track.info.tuning;
  const edgeGuard = appearance.backgroundMode === 'black'
    ? Math.max(32, Math.min(width, height) * 0.055) + unit * 6
    : 0;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${(unit * 10.5).toFixed(1)}px ${fontStack(appearance.noteFont, 'sans-serif')}`;

  if (horizontal) {
    const x = Math.max(unit * 26 + edgeGuard, hitX - gap * 0.72);
    ctx.textAlign = 'right';
    for (let i = 0; i < stringYs.length; i += 1) {
      const parts: string[] = [];
      if (appearance.showStringNumbers) parts.push(String(i + 1));
      if (appearance.showStringLabels) {
        const value = labels[labels.length - 1 - i];
        if (Number.isFinite(value)) parts.push(tuningName(value));
      }
      const text = parts.filter(Boolean).join(' ');
      if (!text) continue;
      ctx.fillStyle = rgba(appearance.stringColor, isLight ? 0.65 : 0.6);
      ctx.fillText(text, x, stringYs[i]);
    }
    ctx.restore();
    return;
  }

  const y = Math.min(height - unit * 16 - edgeGuard, hitY + gap * 0.72);
  ctx.textAlign = 'center';
  for (let i = 0; i < stringXs.length; i += 1) {
    const parts: string[] = [];
    if (appearance.showStringNumbers) parts.push(String(i + 1));
    if (appearance.showStringLabels) {
      const value = labels[labels.length - 1 - i];
      if (Number.isFinite(value)) parts.push(tuningName(value));
    }
    const text = parts.filter(Boolean).join(' ');
    if (!text) continue;
    ctx.fillStyle = rgba(appearance.stringColor, isLight ? 0.62 : 0.55);
    ctx.fillText(text, stringXs[i], y);
  }
  ctx.restore();
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, Math.max(1, low))}…`;
}

/** Shared HUD inset; pure-black frames keep text away from the edge fade. */
function hudPadding(geometry: LaneGeometry, appearance: AppearanceSettings): number {
  return appearance.backgroundMode === 'black'
    ? Math.max(geometry.hudPad, Math.min(geometry.width, geometry.height) * 0.075)
    : geometry.hudPad;
}

/**
 * READY countdown and combo counter live on the lane plane, so they are drawn
 * into the lane layer and follow the perspective view instead of floating flat
 * over a tilted lane.
 */
function drawLaneHud(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  frame: LaneFrame,
  light: boolean,
  energy: number,
): void {
  const { width, unit } = geometry;
  const hudPad = hudPadding(geometry, appearance);
  const text = light ? '#241b10' : '#f4f8ff';
  const portrait = appearsPortrait(geometry);
  if (appearance.combo && frame.combo > 0) {
    const comboScale = clamp(Number(appearance.comboScale) || 1, 0.4, 3);
    const pop = 1 + Math.min(0.14, energy * 0.12);
    const comboYOffset = portrait && (appearance.showTitle || appearance.showArtist)
      ? geometry.titleSize * 2.15
      : 0;
    const anchorX = width - hudPad;
    const anchorY = hudPad + comboYOffset + unit * 60 * comboScale;
    const numSize = unit * 56 * comboScale;
    ctx.save();
    ctx.translate(anchorX, anchorY);
    ctx.scale(pop, pop);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `900 ${numSize.toFixed(1)}px ${fontStack(appearance.titleFont, 'sans-serif')}`;
    const numGrad = ctx.createLinearGradient(0, -numSize * 0.85, 0, unit * 4);
    if (light) {
      numGrad.addColorStop(0, '#241b10');
      numGrad.addColorStop(1, appearance.accent);
    } else {
      numGrad.addColorStop(0, '#ffffff');
      numGrad.addColorStop(0.65, '#edf6ff');
      numGrad.addColorStop(1, mix(appearance.accent, '#ffffff', 0.35));
    }
    ctx.fillStyle = numGrad;
    if (!light) {
      ctx.shadowColor = rgba(appearance.accent, 0.42 + Math.min(0.35, energy * 0.3));
      ctx.shadowBlur = unit * (10 + energy * 8);
    }
    const comboText = String(frame.combo);
    ctx.fillText(comboText, 0, 0);
    ctx.shadowBlur = 0;

    // Accent divider rule + tracked COMBO tag.
    const ruleW = Math.max(unit * 44 * comboScale, ctx.measureText(comboText).width * 0.82);
    const rule = ctx.createLinearGradient(-ruleW, 0, 0, 0);
    rule.addColorStop(0, rgba(appearance.accent, 0));
    rule.addColorStop(0.55, rgba(appearance.accent, 0.78));
    rule.addColorStop(1, rgba(appearance.accent2, 0.92));
    ctx.fillStyle = rule;
    ctx.fillRect(-ruleW, unit * 5 * comboScale, ruleW, Math.max(1.2, unit * 2));

    ctx.font = `800 ${(unit * 10 * comboScale).toFixed(1)}px ${fontStack(appearance.titleFont, 'sans-serif')}`;
    ctx.fillStyle = rgba(appearance.accent, 0.94);
    ctx.fillText('C O M B O', 0, unit * 20 * comboScale);
    ctx.restore();
  }
  if (frame.clockMs < 0) {
    const readyScale = clamp(Number(appearance.readyScale) || 1, 0.4, 3);
    const seconds = Math.max(1, Math.ceil(-frame.clockMs / 1000));
    const remainFrac = (((-frame.clockMs) % 1000) || 1000) / 1000;
    const elapsedFrac = 1 - remainFrac;
    const beatPop = 1 + Math.max(0, 1 - elapsedFrac * 3.8) * 0.16;
    const r = unit * 44 * readyScale;
    const horizontal = geometry.orientation === 'horizontal';
    const cy = horizontal ? geometry.cy : geometry.hitY - unit * 102 * readyScale;
    const cx = horizontal ? geometry.hitX + (width - geometry.hitX) * 0.34 : geometry.cx;

    ctx.save();
    ctx.translate(cx, cy);
    // Outer subtle geometric diamond frame.
    ctx.strokeStyle = rgba(appearance.accent, 0.22);
    ctx.lineWidth = Math.max(1, unit * 1.4);
    diamondPath(ctx, 0, 0, r * 2.45, r * 2.45);
    ctx.stroke();

    // Base ring + sweeping beat countdown arc.
    ctx.strokeStyle = rgba(appearance.stringColor, 0.22);
    ctx.lineWidth = Math.max(1.5, unit * 2.4 * readyScale * 0.7);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = appearance.accent;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, unit * 3.2 * readyScale * 0.75);
    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remainFrac);
    ctx.stroke();

    // READY label above reticle.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${(unit * 12.5 * readyScale).toFixed(1)}px ${fontStack(appearance.titleFont, 'sans-serif')}`;
    ctx.fillStyle = rgba(appearance.accent, 0.92);
    ctx.fillText('R E A D Y', 0, -r - unit * 16 * readyScale);

    // Pulsing countdown digit centered in reticle.
    ctx.scale(beatPop, beatPop);
    ctx.font = `900 ${(unit * 42 * readyScale).toFixed(1)}px ${fontStack(appearance.titleFont, 'sans-serif')}`;
    ctx.fillStyle = rgba(text, 0.94);
    if (!light) {
      ctx.shadowColor = rgba(appearance.accent, 0.5);
      ctx.shadowBlur = unit * 14;
    }
    ctx.fillText(String(seconds), 0, unit * 2 * readyScale);
    ctx.shadowBlur = 0;
    ctx.restore();
  }
}

function drawMetaPills(
  ctx: CanvasRenderingContext2D,
  items: string[],
  startX: number,
  topY: number,
  maxWidth: number,
  centered: boolean,
  unit: number,
  fontSize: number,
  fontFamily: string,
  appearance: AppearanceSettings,
  light: boolean,
): void {
  if (items.length === 0) return;
  ctx.save();
  ctx.font = `700 ${fontSize.toFixed(1)}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const padX = unit * 9;
  const pillH = fontSize * 1.65;
  const gap = unit * 6;
  const measured = items.map((label) => ({
    label,
    w: ctx.measureText(label).width + padX * 2,
  }));

  // Keep only pills that fit cleanly within maxWidth.
  const visiblePills: Array<{ label: string; w: number }> = [];
  let totalW = 0;
  for (const pill of measured) {
    const nextW = totalW + (visiblePills.length > 0 ? gap : 0) + pill.w;
    if (nextW > maxWidth && visiblePills.length > 0) break;
    visiblePills.push(pill);
    totalW = nextW;
  }

  let cursorX = centered ? startX - totalW / 2 : startX;
  const cy = topY + pillH / 2;
  for (let i = 0; i < visiblePills.length; i += 1) {
    const pill = visiblePills[i];
    const isAccent = i === 0;
    const fill = isAccent
      ? rgba(appearance.accent, light ? 0.14 : 0.13)
      : (light ? 'rgba(36, 27, 16, 0.065)' : 'rgba(226, 238, 252, 0.06)');
    const stroke = isAccent
      ? rgba(appearance.accent, light ? 0.36 : 0.38)
      : (light ? 'rgba(36, 27, 16, 0.16)' : 'rgba(226, 238, 252, 0.14)');
    roundRectPath(ctx, cursorX, topY, pill.w, pillH, pillH * 0.36);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.7, unit * 0.9);
    ctx.stroke();

    ctx.fillStyle = isAccent
      ? (light ? appearance.accent : mix(appearance.accent, '#ffffff', 0.35))
      : (light ? 'rgba(36, 27, 16, 0.72)' : 'rgba(226, 238, 252, 0.74)');
    ctx.fillText(truncate(ctx, pill.label, Math.max(36, pill.w - padX)), cursorX + pill.w / 2, cy + unit * 0.5);
    cursorX += pill.w + gap;
  }
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  appearance: AppearanceSettings,
  score: LoadedScore,
  track: TrackScore,
  frame: LaneFrame,
  trackLabel: string,
): void {
  const { width, height, unit } = geometry;
  const hudPad = hudPadding(geometry, appearance);
  const light = isLightBackground(appearance);
  const text = light ? '#241b10' : '#f4f8ff';
  const soft = light ? 'rgba(36,27,16,0.64)' : 'rgba(226,238,252,0.64)';
  const horizontal = geometry.orientation === 'horizontal';
  const portrait = !horizontal && height >= width * 0.96;
  const titleFontFamily = fontStack(appearance.titleFont, 'sans-serif');
  const spineGap = portrait ? 0 : unit * 14;
  // In landscape vertical-lane mode, keep header text left of the falling columns;
  // in horizontal-lane mode, the lane sits across the middle vertically so top-left has generous width.
  const laneLeftEdge = geometry.left - geometry.gap * 1.12;
  const textLimit = portrait
    ? width - hudPad * 2
    : horizontal
      ? Math.max(160, width * 0.56 - hudPad - spineGap)
      : Math.max(120, Math.min(width - hudPad * 2 - spineGap, laneLeftEdge - hudPad * 1.4 - spineGap));

  if (appearance.backgroundMode !== 'black'
    && portrait && (appearance.showTitle || appearance.showArtist || appearance.showMeta)) {
    const hudBottom = hudPad + geometry.titleSize * 2.6 + geometry.metaSize * 2.5;
    const scrim = ctx.createLinearGradient(0, 0, 0, hudBottom);
    scrim.addColorStop(0, rgba(appearance.backgroundTop, 0.96));
    scrim.addColorStop(0.6, rgba(appearance.backgroundTop, 0.74));
    scrim.addColorStop(1, rgba(appearance.backgroundTop, 0));
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, hudBottom);
  }
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const blockStartY = hudPad;
  const textStartX = portrait ? width / 2 : hudPad + spineGap;
  let cursorY = hudPad;
  if (appearance.showTitle) {
    const title = score.meta.title || trackLabel || 'Untitled';
    let titleFont = geometry.titleSize;
    ctx.font = `850 ${titleFont.toFixed(1)}px ${titleFontFamily}`;
    const natural = ctx.measureText(title).width;
    if (natural > textLimit) {
      titleFont = Math.max(geometry.titleSize * 0.62, titleFont * textLimit / natural * 0.98);
      ctx.font = `850 ${titleFont.toFixed(1)}px ${titleFontFamily}`;
    }
    ctx.fillStyle = text;
    if (!light) {
      ctx.shadowColor = rgba(appearance.accent, 0.22);
      ctx.shadowBlur = unit * 10;
    }
    const displayTitle = truncate(ctx, title, Math.max(80, textLimit));
    const baseline = cursorY + titleFont * 0.88;
    ctx.textAlign = portrait ? 'center' : 'left';
    ctx.fillText(displayTitle, textStartX, baseline);
    ctx.shadowBlur = 0;

    // Editorial accent rule: centered symmetrical wings in portrait, sleek bar in landscape.
    const measured = ctx.measureText(displayTitle).width;
    const lineY = baseline + titleFont * 0.2;
    const lineH = Math.max(1.5, unit * 2.4);
    if (portrait) {
      const wingW = Math.min(textLimit * 0.45, Math.max(measured * 0.7, unit * 120));
      const line = ctx.createLinearGradient(width / 2 - wingW, 0, width / 2 + wingW, 0);
      line.addColorStop(0, rgba(appearance.accent, 0));
      line.addColorStop(0.25, rgba(appearance.accent, 0.85));
      line.addColorStop(0.5, rgba('#ffffff', light ? 0.5 : 0.9));
      line.addColorStop(0.75, rgba(appearance.accent2, 0.85));
      line.addColorStop(1, rgba(appearance.accent2, 0));
      ctx.fillStyle = line;
      ctx.fillRect(width / 2 - wingW, lineY, wingW * 2, lineH);
    } else {
      const barW = Math.min(textLimit, Math.max(measured * 0.85, unit * 90));
      const line = ctx.createLinearGradient(textStartX, 0, textStartX + barW, 0);
      line.addColorStop(0, rgba(appearance.accent, 0.92));
      line.addColorStop(0.6, rgba(appearance.accent2, 0.45));
      line.addColorStop(1, rgba(appearance.accent2, 0));
      ctx.fillStyle = line;
      ctx.fillRect(textStartX, lineY, barW, lineH);
    }
    cursorY = lineY + geometry.metaSize * 0.62;
  } else {
    cursorY = hudPad + geometry.metaSize * 0.3;
  }

  if (appearance.showArtist && (score.meta.artist || score.meta.album)) {
    ctx.font = `600 ${(geometry.metaSize * 1.04).toFixed(1)}px ${titleFontFamily}`;
    ctx.fillStyle = soft;
    ctx.textAlign = portrait ? 'center' : 'left';
    const artistLine = [score.meta.artist, score.meta.album].filter(Boolean).join('  ·  ');
    const baseline = cursorY + geometry.metaSize * 1.08;
    ctx.fillText(truncate(ctx, artistLine, textLimit), textStartX, baseline);
    cursorY = baseline + geometry.metaSize * 0.62;
  }

  if (appearance.showMeta) {
    const tick = frame.visualTick;
    const bpm = tempoAtTick(score.timeline, Math.max(0, tick));
    const tuning = track.info.tuning.length > 0
      ? track.info.tuning.map((value) => tuningName(value)).filter(Boolean).join(' ')
      : '';
    let keyBadge = '';
    if (appearance.noteColorMode === 'key' && track.notes.length > 0) {
      const idx = Math.max(0, Math.min(track.notes.length - 1, searchNotes(track.notes, 'tick', Math.max(0, tick), true) - 1));
      const refNote = track.notes[idx];
      if (refNote) keyBadge = `KEY ${keySignatureLabel(refNote.keySignature ?? 0, refNote.keySignatureType ?? 0)}`;
    }
    const pills = [
      `${Math.round(bpm)} BPM`,
      keyBadge,
      trackLabel || '',
      tuning || '',
    ].filter(Boolean);
    const pillFontSize = geometry.metaSize * 0.78;
    drawMetaPills(
      ctx,
      pills,
      textStartX,
      cursorY,
      textLimit,
      portrait,
      unit,
      pillFontSize,
      titleFontFamily,
      appearance,
      light,
    );
    cursorY += pillFontSize * 1.75;
  }

  // Landscape vertical luminous accent spine flanking the editorial title block.
  if (!portrait && (appearance.showTitle || appearance.showArtist || appearance.showMeta)) {
    const spineH = Math.max(unit * 28, cursorY - blockStartY - unit * 2);
    const spineW = Math.max(2, unit * 3.4);
    const spine = ctx.createLinearGradient(0, blockStartY, 0, blockStartY + spineH);
    spine.addColorStop(0, appearance.accent);
    spine.addColorStop(1, rgba(appearance.accent2, 0.65));
    ctx.fillStyle = spine;
    roundRectPath(ctx, hudPad, blockStartY + unit * 3, spineW, spineH, spineW / 2);
    ctx.fill();
  }

  // On pure-black frames the progress bar is inset: a full-bleed bar would put
  // bright pixels on the frame border and create a seam when compositing.
  const progressInset = appearance.backgroundMode === 'black'
    ? Math.max(10, Math.min(width, height) * 0.03)
    : 0;
  const barH = Math.max(2, unit * 3);
  if (appearance.showProgress && frame.scoreDurationMs > 0) {
    const progress = clamp01(frame.clockMs / frame.scoreDurationMs);
    const barX = progressInset;
    const barW = width - progressInset * 2;
    const y = height - barH - progressInset;
    ctx.fillStyle = rgba('#ffffff', light ? 0.16 : 0.12);
    ctx.fillRect(barX, y, barW, barH);
    const gradient = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    gradient.addColorStop(0, appearance.accent);
    gradient.addColorStop(1, appearance.accent2);
    ctx.fillStyle = gradient;
    ctx.fillRect(barX, y, barW * progress, barH);
    // Luminous diamond playhead marker sitting cleanly above the bottom edge.
    const headX = clamp(barX + barW * progress, barX + barH, barX + barW - barH);
    const headR = Math.max(3, barH * 1.5);
    const headY = Math.min(y + barH / 2, height - headR * 1.15);
    ctx.fillStyle = rgba(appearance.accent, 0.36);
    diamondPath(ctx, headX, headY, headR * 2.8, headR * 2.8);
    ctx.fill();
    ctx.fillStyle = light ? appearance.accent : '#ffffff';
    diamondPath(ctx, headX, headY, headR * 1.65, headR * 1.65);
    ctx.fill();
  }

  if (appearance.showWatermark && appearance.watermark.trim()) {
    ctx.textAlign = 'right';
    ctx.font = `700 ${(unit * 9.5).toFixed(1)}px ${titleFontFamily}`;
    ctx.fillStyle = light ? 'rgba(36,27,16,0.44)' : 'rgba(226,238,252,0.42)';
    const y = appearance.showProgress
      ? height - barH - progressInset - unit * 6
      : height - progressInset - unit * 7;
    ctx.fillText(`${appearance.watermark.trim()}  ·  alphaTab`, width - hudPad * 0.7, y);
  }

  ctx.restore();
}

function appearsPortrait(geometry: LaneGeometry): boolean {
  return geometry.height >= geometry.width * 0.96;
}

/** Cached transparent layer used for the perspective warp (one per frame size). */
const laneLayerCache = new Map<string, HTMLCanvasElement>();

function acquireLaneLayer(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${width}x${height}`;
  let canvas = laneLayerCache.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    laneLayerCache.set(key, canvas);
    if (laneLayerCache.size > 3) {
      const oldest = laneLayerCache.keys().next().value;
      if (oldest !== undefined) laneLayerCache.delete(oldest);
    }
  }
  return canvas;
}

/** Camera distance in normalized units; controls how much the far edge shrinks. */
const PERSPECTIVE_CAMERA = 2.4;

/**
 * Draws the lane layer as a plane rotated about the horizontal or vertical axis.
 * No element is ever enlarged: the near edge keeps scale 1 and the far edge
 * shrinks, so the projected picture is narrower than the frame (by cos on the
 * depth axis) and the margins show the background. The result is centred on the
 * rotation axis, matching a real camera looking at a tilted plane.
 */
function drawPerspective(
  ctx: CanvasRenderingContext2D,
  layer: HTMLCanvasElement,
  width: number,
  height: number,
  axis: 'vertical' | 'horizontal',
  angleDeg: number,
): void {
  const radians = (angleDeg * Math.PI) / 180;
  const sin = Math.sin(radians);
  const cos = Math.cos(radians);
  const absSin = Math.abs(sin);
  const vertical = axis === 'vertical';
  const length = vertical ? height : width;
  const halfLength = length / 2;
  const steps = Math.max(64, Math.round(length / 3));
  const positions = new Float64Array(steps + 1);
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * 2 - 1;
    // Near edge scale = 1; far edge = (d - |sin|) / (d + |sin|).
    const scale = (PERSPECTIVE_CAMERA - absSin) / (PERSPECTIVE_CAMERA - t * sin);
    positions[i] = halfLength + t * cos * scale * halfLength;
  }
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const srcStep = length / steps;
  for (let i = 0; i < steps; i += 1) {
    const start = Math.round(Math.min(positions[i], positions[i + 1]));
    const end = Math.round(Math.max(positions[i], positions[i + 1]));
    if (end <= start) continue;
    const mid = ((i + 0.5) / steps) * 2 - 1;
    const scale = (PERSPECTIVE_CAMERA - absSin) / (PERSPECTIVE_CAMERA - mid * sin);
    if (vertical) {
      const destW = width * scale;
      ctx.drawImage(
        layer,
        0, i * srcStep, width, srcStep,
        (width - destW) / 2, start, destW, end - start,
      );
    } else {
      const destH = height * scale;
      ctx.drawImage(
        layer,
        i * srcStep, 0, srcStep, height,
        start, (height - destH) / 2, end - start, destH,
      );
    }
  }
  ctx.restore();
}

/** All lane layers between the background and the flat HUD. */
function drawLaneScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  score: LoadedScore,
  track: TrackScore,
  settings: ProjectSettings,
  frame: LaneFrame,
  effects: HitEffects,
  geometry: LaneGeometry,
  light: boolean,
  perspective: boolean,
): void {
  const appearance = settings.appearance;
  const timeMode = settings.layout.spacing === 'time';
  const horizontal = geometry.orientation === 'horizontal';
  const effectClockMs = frame.effectClockMs ?? frame.clockMs;
  drawLaneGlow(ctx, geometry, appearance, perspective);

  const visible: VisibleNote[] = [];
  const pastSpanPx = horizontal ? geometry.hitX + geometry.noteW * 2 : height - geometry.hitY + geometry.noteH * 2;
  const aheadSpanPx = horizontal ? width - geometry.hitX + geometry.noteW * 3 : geometry.hitY + geometry.noteH * 3;
  const pastMargin = timeMode
    ? pastSpanPx / Math.max(0.0001, geometry.pxPerMs)
    : pastSpanPx / Math.max(0.0001, geometry.pxPerTick);
  const aheadMargin = timeMode
    ? aheadSpanPx / Math.max(0.0001, geometry.pxPerMs)
    : aheadSpanPx / Math.max(0.0001, geometry.pxPerTick);

  const notes = track.notes;
  const bounds = scanBounds(notes);
  const firstIndex = timeMode
    ? searchNotes(notes, 'timeMs', frame.visualMs - pastMargin - bounds.noteSpanMs, false)
    : searchNotes(notes, 'tick', frame.visualTick - pastMargin - bounds.noteSpanTicks, false);
  const approaches: Array<StringApproach | null> = new Array(geometry.stringCount).fill(null);
  for (let index = firstIndex; index < notes.length; index += 1) {
    const note = notes[index];
    if (timeMode) {
      if (note.endTimeMs < frame.visualMs - pastMargin) continue;
      if (note.timeMs > frame.visualMs + aheadMargin) break;
    } else {
      if (note.endTick < frame.visualTick - pastMargin) continue;
      if (note.tick > frame.visualTick + aheadMargin) break;
    }
    const pos = mapNotePos(note, settings, frame, geometry);
    if (horizontal) {
      if (pos.endX < -geometry.noteW * 2) continue;
      if (pos.x > width + geometry.noteW * 3) continue;
    } else {
      if (pos.endY > height + geometry.noteH * 2) continue;
      if (pos.y < -geometry.noteH * 3) continue;
    }
    const col = clamp(note.string - 1, 0, geometry.stringCount - 1);
    const hit = frame.clockMs > note.timeMs + 0.01;
    visible.push({ note, x: pos.x, y: pos.y, endX: pos.endX, endY: pos.endY, hit });
    if (!hit) {
      const p = horizontal
        ? (pos.x >= geometry.hitX - geometry.noteW * 0.25 ? clamp01(1 - (pos.x - geometry.hitX) / Math.max(1, geometry.noteW * 3.4)) : 0)
        : (pos.y <= geometry.hitY + geometry.noteH * 0.25 ? clamp01(1 - (geometry.hitY - pos.y) / Math.max(1, geometry.noteH * 3.4)) : 0);
      if (p > (approaches[col]?.proximity ?? 0)) {
        approaches[col] = { proximity: p, color: laneNoteColor(note, appearance) };
      }
    }
  }

  const activeBends = collectActiveBends(notes, bounds, settings, appearance, frame, geometry);
  drawStringLines(ctx, geometry, appearance, effects, effectClockMs, approaches, activeBends);
  if (appearance.showBeatGuides) drawBeatGuides(ctx, geometry, appearance, score, settings, frame);

  const merged = planMergedGroups(notes, settings, appearance, geometry);
  // The judgement line acts as a mask on the past side of the line.
  ctx.save();
  ctx.beginPath();
  if (horizontal) {
    const clipLeft = geometry.hitX - Math.max(0.5, geometry.unit * 0.4);
    ctx.rect(clipLeft, 0, width - clipLeft, height);
  } else {
    const clipBottom = geometry.hitY + Math.max(0.5, geometry.unit * 0.4);
    ctx.rect(0, 0, width, clipBottom);
  }
  ctx.clip();
  drawMergedBodies(ctx, geometry, appearance, settings, frame, merged.groups);
  const linkPast = timeMode
    ? Math.min(frame.visualMs - pastMargin, frame.clockMs - bounds.linkSpanMs - 1)
    : Math.min(
        frame.visualTick - pastMargin,
        tickAtTime(score.timeline, frame.clockMs) - bounds.linkSpanTicks - 1,
      );
  const linkAheadPx = horizontal ? width - geometry.hitX + geometry.noteW * 8 : geometry.hitY + geometry.noteH * 8;
  const linkAhead = linkAheadPx / Math.max(0.0001, timeMode ? geometry.pxPerMs : geometry.pxPerTick);
  const linkFrom = timeMode
    ? searchNotes(notes, 'timeMs', linkPast, false)
    : searchNotes(notes, 'tick', linkPast, false);
  const linkTo = timeMode
    ? searchNotes(notes, 'timeMs', frame.visualMs + linkAhead, true)
    : searchNotes(notes, 'tick', frame.visualTick + linkAhead, true);
  drawNoteLinks(ctx, geometry, appearance, settings, frame, notes, linkFrom, linkTo, merged.mergedSourceIds);

  for (const entry of visible) {
    const color = laneNoteColor(entry.note, appearance);
    drawTail(ctx, geometry, appearance, entry.note, entry, color, frame, light);
  }
  drawChordBridges(ctx, geometry, appearance, visible, light);

  for (const entry of visible) {
    if (horizontal ? entry.x + geometry.noteW * 1.2 < geometry.hitX : entry.y - geometry.noteH * 1.2 > geometry.hitY) continue;
    const color = laneNoteColor(entry.note, appearance);
    drawNoteHead(ctx, geometry, appearance, entry.note, entry, color, light, merged.mergedIds.has(entry.note.id));
  }
  ctx.restore();

  const energy = effects.energy(effectClockMs);
  if (appearance.hitFlash > 0 && energy > 0.001) {
    const flashX = horizontal ? geometry.hitX : geometry.cx;
    const flashY = horizontal ? geometry.cy : geometry.hitY;
    const flash = ctx.createRadialGradient(
      flashX, flashY, 0,
      flashX, flashY, Math.max(Math.min(width, height) * 0.32, geometry.span * 0.9),
    );
    flash.addColorStop(0, rgba(appearance.accent, 0.22 * energy * appearance.hitFlash));
    flash.addColorStop(0.55, rgba(appearance.accent2, 0.07 * energy * appearance.hitFlash));
    flash.addColorStop(1, rgba(appearance.accent, 0));
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, width, height);
  }

  drawHitLine(ctx, geometry, appearance, energy, effects, effectClockMs, approaches, activeBends);
  drawActiveBendEffects(ctx, geometry, appearance, frame, activeBends, light);
  effects.draw(ctx, effectClockMs, {
    unit: geometry.unit,
    hitY: geometry.hitY,
    hitX: geometry.hitX,
    orientation: geometry.orientation,
  });
  drawStringLegend(ctx, geometry, appearance, track, light);
  drawLaneHud(ctx, geometry, appearance, frame, light, energy);
}

/** Paint one complete preview/export frame. */
export function drawLaneFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  score: LoadedScore,
  track: TrackScore,
  settings: ProjectSettings,
  frame: LaneFrame,
  effects: HitEffects,
  assets: LaneAssets,
): LaneGeometry {
  const geometry = computeGeometry(width, height, track, settings);
  const appearance = settings.appearance;
  const light = isLightBackground(appearance);
  const axis = settings.layout.perspectiveAxis;
  const angle = clamp(Number(settings.layout.perspectiveAngle) || 0, -60, 60);
  const perspective = (axis === 'vertical' || axis === 'horizontal') && Math.abs(angle) > 0.5;

  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, geometry, appearance, assets);

  let warped = false;
  if (perspective) {
    const layer = acquireLaneLayer(width, height);
    const layerCtx = layer?.getContext('2d') ?? null;
    if (layerCtx) {
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.clearRect(0, 0, width, height);
      drawLaneScene(layerCtx, width, height, score, track, settings, frame, effects, geometry, light, true);
      drawPerspective(ctx, layer as HTMLCanvasElement, width, height, axis as 'vertical' | 'horizontal', angle);
      warped = true;
    }
  }
  if (!warped) {
    drawLaneScene(ctx, width, height, score, track, settings, frame, effects, geometry, light, false);
  }

  if (appearance.backgroundMode === 'black') drawFrameEdgeFade(ctx, width, height);
  drawHud(ctx, geometry, appearance, score, track, frame, track.info.name);
  return geometry;
}

/** Paint only the flat 2D HUD overlay (used on top of WebGL2 frames when HUD items are enabled). */
export function drawHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  score: LoadedScore,
  track: TrackScore,
  settings: ProjectSettings,
  frame: LaneFrame,
): void {
  const appearance = settings.appearance;
  if (
    !appearance.showTitle
    && !appearance.showArtist
    && !appearance.showMeta
    && !appearance.showProgress
    && !appearance.showWatermark
    && !(appearance.combo && frame.combo > 1)
    && !(frame.clockMs < 0 && frame.leadInMs > 0)
  ) {
    return;
  }
  const geometry = computeGeometry(width, height, track, settings);
  const light = isLightBackground(appearance);
  drawLaneHud(ctx, geometry, appearance, frame, light, 0);
  drawHud(ctx, geometry, appearance, score, track, frame, track.info.name);
}
