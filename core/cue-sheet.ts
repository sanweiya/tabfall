/**
 * Standardized timeline cue-sheet exporter (for Baku / Blender / external
 * motion-graphics pipelines) and a zero-dependency POSIX ustar TAR packer
 * used to export lossless RGBA PNG image sequences directly from the browser.
 */
import { timeAtTick } from './timeline';
import type {
  BendPoint,
  LaneNote,
  LoadedScore,
  NoteLink,
  ScoreMeta,
  TechniqueTag,
  TrackInfo,
  TrackScore,
} from './types';

export interface CueSheetBar {
  index: number;
  startTick: number;
  endTick: number;
  timeMs: number;
  endTimeMs: number;
  bpm: number;
}

export interface CueSheetNote {
  id: number;
  string: number;
  fret: number;
  text: string;
  tick: number;
  endTick: number;
  timeMs: number;
  endTimeMs: number;
  durationMs: number;
  velocity: number;
  barIndex: number;
  beatIndex: number;
  voiceIndex: number;
  keySignature: number;
  keySignatureType: number;
  chordSize: number;
  tags: TechniqueTag[];
  tieCount: number;
  link?: NoteLink;
  bendPoints?: BendPoint[];
}

export interface CueSheet {
  schema: 'tabfall.cuesheet.v1';
  exportedAt: string;
  fileName: string;
  meta: Omit<ScoreMeta, 'tracks'>;
  track: TrackInfo;
  timing: {
    leadInSec: number;
    outroSec: number;
    initialBpm: number;
    durationMs: number;
    endTick: number;
  };
  bars: CueSheetBar[];
  notes: CueSheetNote[];
}

function serializeNote(note: LaneNote): CueSheetNote {
  const out: CueSheetNote = {
    id: note.id,
    string: note.string,
    fret: note.fret,
    text: note.text,
    tick: note.tick,
    endTick: note.endTick,
    timeMs: Number(note.timeMs.toFixed(3)),
    endTimeMs: Number(note.endTimeMs.toFixed(3)),
    durationMs: Number(note.durationMs.toFixed(3)),
    velocity: note.velocity,
    barIndex: note.barIndex,
    beatIndex: note.beatIndex,
    voiceIndex: note.voiceIndex,
    keySignature: note.keySignature,
    keySignatureType: note.keySignatureType,
    chordSize: note.chordSize,
    tags: [...note.tags],
    tieCount: note.tieCount,
  };
  if (note.link) {
    out.link = {
      ...note.link,
      targetTimeMs: Number(note.link.targetTimeMs.toFixed(3)),
    };
  }
  if (note.bendPoints && note.bendPoints.length >= 2) {
    out.bendPoints = note.bendPoints.map((pt) => ({
      t: Number(pt.t.toFixed(4)),
      value: Number(pt.value.toFixed(4)),
    }));
  }
  return out;
}

/** Build a deterministic, self-contained timeline cue-sheet JSON object. */
export function buildCueSheet(
  loaded: LoadedScore,
  track: TrackScore,
  options: { leadInSec?: number; outroSec?: number } = {},
): CueSheet {
  const bars: CueSheetBar[] = loaded.timeline.segments.map((seg, idx) => ({
    index: idx,
    startTick: seg.startTick,
    endTick: seg.endTick,
    timeMs: Number(timeAtTick(loaded.timeline, seg.startTick).toFixed(3)),
    endTimeMs: Number(timeAtTick(loaded.timeline, seg.endTick).toFixed(3)),
    bpm: Number(seg.bpm.toFixed(3)),
  }));
  const { tracks: _tracks, ...metaSummary } = loaded.meta;
  return {
    schema: 'tabfall.cuesheet.v1',
    exportedAt: new Date().toISOString(),
    fileName: loaded.fileName,
    meta: metaSummary,
    track: { ...track.info, tuning: [...track.info.tuning] },
    timing: {
      leadInSec: options.leadInSec ?? 0,
      outroSec: options.outroSec ?? 0,
      initialBpm: loaded.timeline.initialBpm,
      durationMs: Number(loaded.timeline.durationMs.toFixed(3)),
      endTick: loaded.timeline.endTick,
    },
    bars,
    notes: track.notes.map(serializeNote),
  };
}

export interface TarEntry {
  name: string;
  data: Uint8Array;
}

function writeAscii(buf: Uint8Array, offset: number, text: string, maxLen: number): void {
  const len = Math.min(text.length, maxLen);
  for (let i = 0; i < len; i += 1) {
    buf[offset + i] = text.charCodeAt(i) & 0x7f;
  }
}

function writeOctal(buf: Uint8Array, offset: number, value: number, width: number): void {
  const str = Math.max(0, Math.floor(value)).toString(8).padStart(width - 1, '0');
  writeAscii(buf, offset, str.slice(-(width - 1)), width - 1);
  buf[offset + width - 1] = 0;
}

/**
 * Pack files into a standard uncompressed POSIX ustar `.tar` archive.
 * Used for lossless RGBA PNG image-sequence export in the browser.
 */
export function packTarArchive(entries: TarEntry[]): Uint8Array {
  let totalBytes = 1024; // two trailing zero 512-byte EOF blocks
  for (const entry of entries) {
    const padded = Math.ceil(entry.data.byteLength / 512) * 512;
    totalBytes += 512 + padded;
  }
  const archive = new Uint8Array(totalBytes);
  let cursor = 0;
  const mtime = Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const header = archive.subarray(cursor, cursor + 512);
    writeAscii(header, 0, entry.name, 100);
    writeOctal(header, 100, 0o644, 8);
    writeOctal(header, 108, 0, 8);
    writeOctal(header, 116, 0, 8);
    writeOctal(header, 124, entry.data.byteLength, 12);
    writeOctal(header, 136, mtime, 12);
    // Checksum field filled with ASCII spaces before computing sum.
    for (let i = 148; i < 156; i += 1) header[i] = 0x20;
    header[156] = 0x30; // '0' regular file
    writeAscii(header, 257, 'ustar\0', 6);
    writeAscii(header, 263, '00', 2);

    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i];
    const check = sum.toString(8).padStart(6, '0');
    writeAscii(header, 148, check, 6);
    header[154] = 0;
    header[155] = 0x20;

    cursor += 512;
    archive.set(entry.data, cursor);
    cursor += Math.ceil(entry.data.byteLength / 512) * 512;
  }

  return archive;
}
