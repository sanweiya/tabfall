/** Public data model shared by the parser, renderer, UI and exporter. */

export type SpacingMode = 'beat' | 'time';
export type LaneOrientation = 'vertical' | 'horizontal';
export type NoteShape = 'capsule' | 'circle' | 'square' | 'text' | 'diamond';
export type NoteColorMode = 'uniform' | 'voice' | 'key';
export type HitEffectKind = 'phigros' | 'smoke' | 'spark' | 'ripple' | 'prism' | 'cyber' | 'none';
export type TailMode = 'off' | 'long' | 'all';
export type SmoothLookahead = 'off' | 'conservative' | 'normal' | 'aggressive';
export type StringOrder = 'high-right' | 'high-left';
export type BackgroundMode = 'gradient' | 'black';
export type PerspectiveAxis = 'off' | 'vertical' | 'horizontal';
export type ConnectionStyle = 'line' | 'ribbon' | 'dashed';

export interface TrackInfo {
  index: number;
  name: string;
  instrument: string;
  stringCount: number;
  tuning: number[];
  noteCount: number;
  isPercussion: boolean;
  isStringed: boolean;
}

export interface ScoreMeta {
  title: string;
  subtitle: string;
  artist: string;
  album: string;
  tempo: number;
  barCount: number;
  trackCount: number;
  durationMs: number;
  endTick: number;
  hasBackingTrack: boolean;
  tracks: TrackInfo[];
}

export type TechniqueTag =
  | 'bend'
  | 'harmonic'
  | 'palmMute'
  | 'letRing'
  | 'legato'
  | 'slide'
  | 'vibrato'
  | 'dead'
  | 'staccato'
  | 'ghost'
  | 'tap'
  | 'trill'
  | 'tremolo'
  | 'accent'
  | 'tie';

export interface NoteLink {
  kind: 'legato' | 'slide';
  targetId: number;
  targetTick: number;
  targetTimeMs: number;
  targetString: number;
}

export interface LaneNote {
  id: number;
  /** Absolute MIDI tick in the played timeline (repeats resolved). */
  tick: number;
  /** Absolute end tick derived from the written duration (ties merged). */
  endTick: number;
  timeMs: number;
  endTimeMs: number;
  durationMs: number;
  string: number;
  fret: number;
  text: string;
  velocity: number;
  barIndex: number;
  beatIndex: number;
  /** alphaTab voice index inside the bar (0 = upper/melody voice, 1 = lower/bass voice, ...). */
  voiceIndex: number;
  /** MasterBar key signature (-7..+7 in circle of fifths, 0 = C major / A minor). */
  keySignature: number;
  /** MasterBar key signature mode (0 = Major, 1 = Minor). */
  keySignatureType: number;
  occurrence: number;
  /** Number of notes sounding at the same instant (a chord has > 1). */
  chordSize: number;
  tags: TechniqueTag[];
  /** Number of tied note heads merged into this one. */
  tieCount: number;
  /** Hammer-on / pull-off / slide target, when this note starts a connection. */
  link?: NoteLink;
}

export interface TrackScore {
  info: TrackInfo;
  notes: LaneNote[];
}

export interface ProjectSettings {
  layout: LayoutSettings;
  appearance: AppearanceSettings;
  video: VideoSettings;
}

export interface LayoutSettings {
  /** Lane scrolling direction: 'vertical' (top->bottom) or 'horizontal' (traditional tab right->left). */
  orientation: LaneOrientation;
  /** Spacing mode: beat-linear (musical length) or time-linear (seconds). */
  spacing: SpacingMode;
  /** Pixels per quarter note at a 1080 px reference height (beat mode). */
  pxPerBeat: number;
  /** Pixels per second at a 1080 px reference height (time mode). */
  pxPerSecond: number;
  /** Hit line position as a fraction of the frame height. */
  hitLineRatio: number;
  /** String gap multiplier around a responsive base. */
  laneWidth: number;
  /** Lane center offset as a fraction of the frame width. */
  laneOffset: number;
  /** Note size multiplier. */
  noteScale: number;
  leadInSec: number;
  outroSec: number;
  /** Perspective view of the lane: 'vertical' / 'horizontal' rotates the plane. */
  perspectiveAxis: PerspectiveAxis;
  /** Tilt in degrees, -60..60; sign flips the near edge. */
  perspectiveAngle: number;
  /** 0..1 first-order smoothing strength for the scroll motion. */
  smoothing: number;
  lookahead: SmoothLookahead;
}

export interface AppearanceSettings {
  /** Named preset currently active (for the UI chip state). */
  preset: string;
  /** 'black' renders a pure #000 frame for additive/screen compositing. */
  backgroundMode: BackgroundMode;
  backgroundTop: string;
  backgroundBottom: string;
  backgroundImage: string | null;
  backgroundImageDim: number;
  backgroundImageBlur: number;
  lanePanel: number;
  laneGlow: number;
  accent: string;
  accent2: string;

  stringColor: string;
  stringWidth: number;
  stringOpacity: number;
  showStringLabels: boolean;
  showStringNumbers: boolean;
  stringOrder: StringOrder;

  noteWidth: number;
  noteHeight: number;
  noteRadius: number;
  noteShape: NoteShape;
  noteColorMode: NoteColorMode;
  /** Four colours for GP voices (Voice 1 upper .. Voice 4). */
  voiceColors: string[];
  /** Twelve colours mapped to the 12 tonic pitch classes (C, C#, D, Eb, E, F, F#, G, Ab, A, Bb, B). */
  keyColors: string[];
  /** Kept for backward compatibility with older stored settings. */
  stringColors: string[];
  noteTextColor: string;
  noteAutoText: boolean;
  noteGlow: number;
  noteBorder: number;
  noteFont: string;
  showTechniqueTags: boolean;
  /** Draw harmonic note heads as diamonds regardless of the global shape. */
  harmonicDiamond: boolean;
  /** Connect hammer-on / pull-off / slur notes with a visible link. */
  connectLegato: boolean;
  /** Connect slide origin and target notes with a visible link. */
  connectSlide: boolean;
  connectionStyle: ConnectionStyle;
  /** Merge the shapes of very close connected notes into one continuous body. */
  mergeNearShapes: boolean;
  /** Merge when the note centers are within this many note heights. */
  mergeDistance: number;
  /** Draw a luminous horizontal strum bar linking simultaneous chord notes. */
  showChordBridges: boolean;
  /** Render subtle atmospheric stage light beams and depth motes (non-black mode). */
  stageAtmosphere: boolean;
  tailMode: TailMode;
  tailWidth: number;
  tailOpacity: number;

  showHitLine: boolean;
  hitLineColor: string;
  hitLineWidth: number;
  hitLineGlow: number;
  hitLineExtension: number;
  showBeatGuides: boolean;
  beatGuideOpacity: number;

  hitEffect: HitEffectKind;
  effectIntensity: number;
  effectDuration: number;
  hitFlash: number;
  combo: boolean;

  showTitle: boolean;
  showArtist: boolean;
  showMeta: boolean;
  showProgress: boolean;
  showWatermark: boolean;
  watermark: string;
  titleFont: string;
  titleSize: number;
  /** Scale of the READY countdown block. */
  readyScale: number;
  /** Scale of the combo counter in the top-right corner. */
  comboScale: number;
}

export type ExportContainer = 'mp4' | 'webm';
export type ExportQuality = 'low' | 'normal' | 'high';
export type ExportAudioMode = 'synth' | 'backing' | 'none';

export interface VideoSettings {
  width: number;
  height: number;
  fps: number;
  container: ExportContainer;
  quality: ExportQuality;
  includeAudio: boolean;
  filename: string;
}

export interface LoadedScore {
  meta: ScoreMeta;
  /** The original GP/MusicXML bytes, kept for reloads and backing-track export. */
  bytes: Uint8Array | null;
  tex: string | null;
  fileName: string;
  /** Played-order master bars (repeats already resolved). */
  timeline: import('./timeline').ScoreTimeline;
  tracks: TrackScore[];
  /** Raw alphaTab score, used for embedded backing track and sync points. */
  rawScore: any;
}

export interface AppStatus {
  kind: 'empty' | 'loading' | 'ready' | 'error';
  message?: string;
}

export const DEFAULT_LAYOUT: LayoutSettings = {
  orientation: 'vertical',
  spacing: 'beat',
  pxPerBeat: 150,
  pxPerSecond: 300,
  hitLineRatio: 0.8,
  laneWidth: 1,
  laneOffset: 0,
  noteScale: 1,
  leadInSec: 2,
  outroSec: 1.5,
  smoothing: 0.6,
  lookahead: 'normal',
  perspectiveAxis: 'off',
  perspectiveAngle: 20,
};

export const DEFAULT_KEY_COLORS: string[] = [
  '#3ee8ff', // C
  '#ff6b9d', // C# / Db
  '#ffd166', // D
  '#a78bfa', // Eb / D#
  '#5ef2b6', // E
  '#ff9457', // F
  '#64b5ff', // F# / Gb
  '#ff5fd2', // G
  '#7ee874', // Ab / G#
  '#ffbe55', // A
  '#7c8cff', // Bb / A#
  '#ff6e6e', // B
];

export const DEFAULT_VOICE_COLORS: string[] = ['#3ee8ff', '#ff5fd2', '#ffd166', '#5ef2b6'];

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  preset: 'neon-cyan',
  backgroundMode: 'gradient',
  backgroundTop: '#040812',
  backgroundBottom: '#0a162b',
  backgroundImage: null,
  backgroundImageDim: 0.45,
  backgroundImageBlur: 8,
  lanePanel: 0.36,
  laneGlow: 0.78,
  accent: '#3ee8ff',
  accent2: '#ff4fd8',

  stringColor: '#9fc0d9',
  stringWidth: 1.25,
  stringOpacity: 0.32,
  showStringLabels: false,
  showStringNumbers: false,
  stringOrder: 'high-right',

  noteWidth: 1,
  noteHeight: 1,
  noteRadius: 0.28,
  noteShape: 'capsule',
  noteColorMode: 'voice',
  voiceColors: [...DEFAULT_VOICE_COLORS],
  keyColors: [...DEFAULT_KEY_COLORS],
  stringColors: ['#3ee8ff', '#5ef2b6', '#ffd166', '#ff8c5a', '#ff5fd2', '#9e86ff', '#f6f7fb', '#f6f7fb'],
  noteTextColor: '#ffffff',
  noteAutoText: true,
  noteGlow: 0.7,
  noteBorder: 0.55,
  noteFont: '"Arial Black", "Avenir Next", "PingFang SC", system-ui, sans-serif',
  showTechniqueTags: false,
  harmonicDiamond: true,
  connectLegato: true,
  connectSlide: true,
  connectionStyle: 'ribbon',
  mergeNearShapes: true,
  mergeDistance: 1.6,
  showChordBridges: true,
  stageAtmosphere: true,
  tailMode: 'long',
  tailWidth: 0.5,
  tailOpacity: 0.42,

  showHitLine: true,
  hitLineColor: '#3ee8ff',
  hitLineWidth: 4,
  hitLineGlow: 0.9,
  hitLineExtension: 0.55,
  showBeatGuides: false,
  beatGuideOpacity: 0.14,

  hitEffect: 'phigros',
  effectIntensity: 0.8,
  effectDuration: 0.7,
  hitFlash: 0.6,
  combo: false,

  showTitle: true,
  showArtist: true,
  showMeta: true,
  showProgress: true,
  showWatermark: true,
  watermark: 'TABFALL',
  titleFont: '"Avenir Next", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
  titleSize: 1,
  readyScale: 1.6,
  comboScale: 1.3,
};

export const DEFAULT_VIDEO: VideoSettings = {
  width: 1920,
  height: 1080,
  fps: 60,
  container: 'mp4',
  quality: 'normal',
  includeAudio: true,
  filename: '',
};

export const DEFAULT_SETTINGS: ProjectSettings = {
  layout: DEFAULT_LAYOUT,
  appearance: DEFAULT_APPEARANCE,
  video: DEFAULT_VIDEO,
};

export interface AppearancePreset {
  id: string;
  label: string;
  patch: Partial<AppearanceSettings>;
}

export const APPEARANCE_PRESETS: AppearancePreset[] = [
  {
    id: 'neon-cyan',
    label: '霓虹青',
    patch: {
      backgroundMode: 'gradient',
      backgroundTop: '#040812', backgroundBottom: '#0a162b',
      lanePanel: 0.36, laneGlow: 0.78, accent: '#3ee8ff', accent2: '#ff4fd8',
      stringColor: '#9fc0d9', stringOpacity: 0.32, stringWidth: 1.25,
      voiceColors: ['#3ee8ff', '#ff5fd2', '#ffd166', '#5ef2b6'],
      stringColors: ['#3ee8ff', '#5ef2b6', '#ffd166', '#ff8c5a', '#ff5fd2', '#9e86ff', '#f6f7fb', '#f6f7fb'],
      noteTextColor: '#ffffff', noteAutoText: true, noteGlow: 0.72,
      hitLineColor: '#3ee8ff', hitLineGlow: 0.92, hitEffect: 'phigros',
      hitFlash: 0.62, showChordBridges: true, stageAtmosphere: true,
      showTitle: true, showArtist: true, showMeta: true, showProgress: true, showWatermark: true,
      watermark: 'TABFALL', combo: false,
    },
  },
  {
    id: 'cyber-pink',
    label: '赛博粉',
    patch: {
      backgroundMode: 'gradient',
      backgroundTop: '#0e0517', backgroundBottom: '#210a2d',
      lanePanel: 0.42, laneGlow: 0.9, accent: '#ff4fd8', accent2: '#5cf0ff',
      stringColor: '#e4b3e8', stringOpacity: 0.36, stringWidth: 1.3,
      voiceColors: ['#ff6ce0', '#5ce6ff', '#ffd166', '#b884ff'],
      stringColors: ['#ff6ce0', '#ff8eb0', '#ffd166', '#ff9e66', '#b884ff', '#5ce6ff', '#ffffff', '#ffffff'],
      noteTextColor: '#160614', noteAutoText: true, noteGlow: 0.84,
      hitLineColor: '#ff4fd8', hitLineGlow: 1, hitEffect: 'cyber',
      hitFlash: 0.75, showChordBridges: true, stageAtmosphere: true,
      showTitle: true, showArtist: true, showMeta: true, showProgress: true, showWatermark: true,
      watermark: 'TABFALL', combo: true,
    },
  },
  {
    id: 'midnight-gold',
    label: '暗夜金',
    patch: {
      backgroundMode: 'gradient',
      backgroundTop: '#090703', backgroundBottom: '#1a1308',
      lanePanel: 0.38, laneGlow: 0.65, accent: '#f6c453', accent2: '#ff7e47',
      stringColor: '#cbb68a', stringOpacity: 0.3, stringWidth: 1.2,
      voiceColors: ['#f6c453', '#ff7e47', '#fff0c2', '#b88dff'],
      stringColors: ['#f6c453', '#ffd884', '#ffebb8', '#ff925c', '#e6b86a', '#b69454', '#fff3cf', '#fff3cf'],
      noteTextColor: '#1a1204', noteAutoText: true, noteGlow: 0.62,
      hitLineColor: '#f6c453', hitLineGlow: 0.88, hitEffect: 'smoke',
      hitFlash: 0.55, showChordBridges: true, stageAtmosphere: true,
      showTitle: true, showArtist: true, showMeta: true, showProgress: true, showWatermark: true,
      watermark: 'TABFALL', combo: false,
    },
  },
  {
    id: 'paper',
    label: '纸面和风',
    patch: {
      backgroundMode: 'gradient',
      backgroundTop: '#f4efe6', backgroundBottom: '#e3d9c8',
      lanePanel: 0.24, laneGlow: 0.24, accent: '#a8532a', accent2: '#c93f32',
      stringColor: '#6d6253', stringOpacity: 0.44, stringWidth: 1.15,
      voiceColors: ['#c24532', '#2f7a5b', '#396b96', '#b06d24'],
      stringColors: ['#c24532', '#2f7a5b', '#b06d24', '#396b96', '#725596', '#a84f6e', '#222222', '#222222'],
      noteTextColor: '#241b10', noteAutoText: true, noteGlow: 0.14,
      hitLineColor: '#a8532a', hitLineGlow: 0.48, hitEffect: 'ripple',
      hitFlash: 0.35, showChordBridges: true, stageAtmosphere: true,
      showTitle: true, showArtist: true, showMeta: true, showProgress: true, showWatermark: true,
      watermark: 'TABFALL', combo: false,
    },
  },
  {
    id: 'mono',
    label: '极简银白',
    patch: {
      backgroundMode: 'gradient',
      backgroundTop: '#08090c', backgroundBottom: '#13161d',
      lanePanel: 0.3, laneGlow: 0.38, accent: '#f4f8ff', accent2: '#89a0be',
      stringColor: '#b9c2d0', stringOpacity: 0.34, stringWidth: 1.15,
      voiceColors: ['#f8fbff', '#7ec4ff', '#ffd166', '#b4c1d4'],
      stringColors: ['#f8fbff', '#dde6f2', '#c3d0e0', '#eef4fc', '#cfd9e8', '#b4c1d4', '#ffffff', '#ffffff'],
      noteTextColor: '#090b10', noteAutoText: true, noteGlow: 0.45,
      hitLineColor: '#ffffff', hitLineGlow: 0.72, hitEffect: 'prism',
      hitFlash: 0.5, showChordBridges: true, stageAtmosphere: true,
      showTitle: true, showArtist: true, showMeta: true, showProgress: true, showWatermark: true,
      watermark: 'TABFALL', combo: false,
    },
  },
  {
    id: 'pure-black',
    label: '纯黑叠加',
    patch: {
      backgroundMode: 'black',
      backgroundTop: '#000000', backgroundBottom: '#000000',
      lanePanel: 0, laneGlow: 0.65, accent: '#3ee8ff', accent2: '#ff4fd8',
      stringColor: '#9fc7df', stringOpacity: 0.34, stringWidth: 1.25,
      voiceColors: ['#3ee8ff', '#ff5fd2', '#ffd166', '#5ef2b6'],
      stringColors: ['#3ee8ff', '#5ef2b6', '#ffd166', '#ff8c5a', '#ff5fd2', '#9e86ff', '#f6f7fb', '#f6f7fb'],
      noteTextColor: '#081018', noteAutoText: true, noteGlow: 0.75,
      hitLineColor: '#3ee8ff', hitLineGlow: 0.9, hitEffect: 'phigros',
      hitFlash: 0.55, showChordBridges: true, stageAtmosphere: false,
      showTitle: false, showArtist: false, showMeta: false, showProgress: false, showWatermark: true,
      watermark: 'TABFALL', combo: false,
    },
  },
];

export const RESOLUTIONS = [
  { id: '1080p', label: '横屏 1080p · 16:9', width: 1920, height: 1080 },
  { id: '720p', label: '横屏 720p · 16:9', width: 1280, height: 720 },
  { id: 'portrait', label: '竖屏 1080×1920 · 9:16', width: 1080, height: 1920 },
  { id: 'portrait720', label: '竖屏 720×1280 · 9:16', width: 720, height: 1280 },
  { id: 'square', label: '方形 1080×1080 · 1:1', width: 1080, height: 1080 },
  { id: 'vertical', label: '竖版 1080×1350 · 4:5', width: 1080, height: 1350 },
] as const;
