#!/usr/bin/env npx tsx
/**
 * CLI bridge from TABFALL -> Baku / Blender / external motion-graphics tools.
 *
 * Parses a Guitar Pro / MusicXML / AlphaTex file with alphaTab, resolves GP8
 * backing-track sync points (human-groove audio timing), and exports:
 *   1. `cue-sheet.json`      (notes, bends, slides, legato, bars, exact videoTimeMs)
 *   2. `backing.<ext>`       (raw embedded backing audio, if present)
 *   3. `backing-synced.wav`  (trimmed & faded WAV aligned 1:1 with videoTimeMs = 0)
 *   4. `audio-envelope.json` (per-frame normalized RMS + onset envelope aligned to video frames)
 *
 * Usage:
 *   npx tsx scripts/export-cue-sheet.ts <score-path> <out-dir> [trackIndex] [fps] [leadInSec] [outroSec]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as alphaTab from '@coderline/alphatab';
import { parseScore, pickDefaultTrack } from '../core/score-data';
import { buildCueSheet } from '../core/cue-sheet';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function detectAudioExtension(bytes: Uint8Array): string {
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (riff === 'RIFF' && wave === 'WAVE') return 'wav';
    if (riff === 'OggS') return 'ogg';
    if (riff === 'fLaC') return 'flac';
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'mp3';
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mp3';
  }
  return 'bin';
}

interface SyncMapPoint {
  scoreMs: number;
  audioMs: number;
}

function buildSyncMap(rawScore: any): SyncMapPoint[] {
  const points: SyncMapPoint[] = [];
  try {
    const raw = alphaTab.midi.MidiFileGenerator.generateSyncPoints(rawScore);
    for (const pt of raw ?? []) {
      const scoreMs = Number(pt.synthTime);
      const audioMs = Number(pt.syncTime);
      if (Number.isFinite(scoreMs) && Number.isFinite(audioMs)) {
        points.push({ scoreMs, audioMs });
      }
    }
  } catch {
    return [];
  }
  points.sort((a, b) => a.scoreMs - b.scoreMs);
  const deduped: SyncMapPoint[] = [];
  for (const pt of points) {
    const last = deduped[deduped.length - 1];
    if (last && (Math.abs(last.scoreMs - pt.scoreMs) < 0.01 || pt.audioMs <= last.audioMs)) continue;
    deduped.push(pt);
  }
  return deduped;
}

function scoreToAudioMapper(points: SyncMapPoint[]): (scoreMs: number) => number {
  if (points.length === 0) return (ms) => ms;
  if (points.length === 1) {
    const off = points[0].audioMs - points[0].scoreMs;
    return (ms) => ms + off;
  }
  const tail = points[points.length - 1];
  const prev = points[points.length - 2];
  const tailSlope = (tail.scoreMs - prev.scoreMs) > 0.01
    ? clamp((tail.audioMs - prev.audioMs) / (tail.scoreMs - prev.scoreMs), 0.25, 4)
    : 1;

  return (scoreMs: number) => {
    if (scoreMs <= points[0].scoreMs) return points[0].audioMs + (scoreMs - points[0].scoreMs);
    if (scoreMs >= tail.scoreMs) return tail.audioMs + (scoreMs - tail.scoreMs) * tailSlope;
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid].scoreMs <= scoreMs) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[Math.min(points.length - 1, lo + 1)];
    const span = b.scoreMs - a.scoreMs;
    const ratio = span > 0 ? clamp((scoreMs - a.scoreMs) / span, 0, 1) : 0;
    return a.audioMs + (b.audioMs - a.audioMs) * ratio;
  };
}

interface WavPcm {
  sampleRate: number;
  channels: number;
  samples: Float32Array;
}

function decodePcmWav(bytes: Uint8Array): WavPcm | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let fmtAudioFormat = 1;
  let channels = 2;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;

  let cursor = 12;
  while (cursor + 8 <= bytes.length) {
    const id = tag(cursor);
    const size = view.getUint32(cursor + 4, true);
    const body = cursor + 8;
    if (id === 'fmt ' && size >= 16) {
      fmtAudioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, bytes.length - body);
      break;
    }
    cursor = body + size + (size % 2);
  }
  if (dataOffset < 0 || channels < 1 || sampleRate < 1000) return null;

  const bytesPerSample = Math.max(1, bitsPerSample >> 3);
  const frameBytes = bytesPerSample * channels;
  const frameCount = Math.floor(dataLength / frameBytes);
  const mono = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    let sum = 0;
    const base = dataOffset + i * frameBytes;
    for (let c = 0; c < channels; c += 1) {
      const off = base + c * bytesPerSample;
      let sample = 0;
      if (fmtAudioFormat === 3 && bitsPerSample === 32) sample = view.getFloat32(off, true);
      else if (bitsPerSample === 16) sample = view.getInt16(off, true) / 32768;
      else if (bitsPerSample === 24) {
        let v = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16);
        if (v & 0x800000) v |= ~0xffffff;
        sample = v / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(off, true) / 2147483648;
      }
      sum += sample;
    }
    mono[i] = sum / channels;
  }
  return { sampleRate, channels, samples: mono };
}

function buildAudioEnvelope(wav: WavPcm, fps: number, startAudioMs: number, videoDurationMs: number): {
  fps: number;
  sampleRate: number;
  videoDurationMs: number;
  frameCount: number;
  rms: number[];
  onset: number[];
} {
  const frameCount = Math.max(1, Math.ceil((videoDurationMs / 1000) * fps));
  const rawRms = new Float32Array(frameCount);
  const windowSamples = Math.max(64, Math.round(wav.sampleRate / fps));
  let peak = 1e-6;

  for (let f = 0; f < frameCount; f += 1) {
    const audioSec = (startAudioMs + ((f + 0.5) / fps) * 1000) / 1000;
    const center = Math.round(audioSec * wav.sampleRate);
    const start = Math.max(0, center - (windowSamples >> 1));
    const end = Math.min(wav.samples.length, start + windowSamples);
    let sq = 0;
    if (end > start) {
      for (let i = start; i < end; i += 1) {
        const s = wav.samples[i];
        sq += s * s;
      }
      rawRms[f] = Math.sqrt(sq / (end - start));
      if (rawRms[f] > peak) peak = rawRms[f];
    }
  }

  const rms: number[] = [];
  const onset: number[] = [];
  let prev = 0;
  for (let f = 0; f < frameCount; f += 1) {
    const norm = Math.min(1, rawRms[f] / peak);
    const flux = Math.max(0, norm - prev * 0.86);
    prev = norm * 0.65 + prev * 0.35;
    rms.push(Number(norm.toFixed(4)));
    onset.push(Number(Math.min(1, flux * 2.5).toFixed(4)));
  }

  return { fps, sampleRate: wav.sampleRate, videoDurationMs, frameCount, rms, onset };
}

const [, , inputPath, outDir, trackArg, fpsArg, leadInArg, outroArg] = process.argv;
if (!inputPath || !outDir) {
  console.error('Usage: npx tsx scripts/export-cue-sheet.ts <score-path> <out-dir> [trackIndex] [fps] [leadInSec] [outroSec]');
  process.exit(1);
}

const absInput = path.resolve(inputPath);
const absOut = path.resolve(outDir);
fs.mkdirSync(absOut, { recursive: true });

const bytes = new Uint8Array(fs.readFileSync(absInput));
const raw = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
const loaded = parseScore(raw, { bytes, fileName: path.basename(absInput) });

const trackIndex = trackArg !== undefined ? Number(trackArg) : pickDefaultTrack(loaded.meta.tracks);
const track = loaded.tracks.find((t) => t.info.index === trackIndex) ?? loaded.tracks[0];
if (!track) {
  console.error('No playable track found in score.');
  process.exit(1);
}

const fps = Math.max(15, Math.min(120, Number(fpsArg) || 30));
const leadInSec = Math.max(0, Number(leadInArg ?? 1.5));
const outroSec = Math.max(0, Number(outroArg ?? 1.5));
const syncPoints = buildSyncMap(raw);
const toAudioMs = scoreToAudioMapper(syncPoints);

const audioBar0Ms = toAudioMs(0);
const audioEndMs = toAudioMs(loaded.timeline.durationMs);
const videoStartAudioMs = Math.max(0, audioBar0Ms - leadInSec * 1000);
const actualLeadInMs = audioBar0Ms - videoStartAudioMs;
const videoDurationMs = (audioEndMs - videoStartAudioMs) + outroSec * 1000;

const baseCue = buildCueSheet(loaded, track, { leadInSec: actualLeadInMs / 1000, outroSec });

const enrichedCue = {
  ...baseCue,
  sync: {
    fps,
    hasSyncPoints: syncPoints.length > 0,
    audioBar0Ms: Number(audioBar0Ms.toFixed(3)),
    audioEndMs: Number(audioEndMs.toFixed(3)),
    videoStartAudioMs: Number(videoStartAudioMs.toFixed(3)),
    actualLeadInMs: Number(actualLeadInMs.toFixed(3)),
    videoDurationMs: Number(videoDurationMs.toFixed(3)),
    frameCount: Math.ceil((videoDurationMs / 1000) * fps),
  },
  bars: baseCue.bars.map((bar) => ({
    ...bar,
    videoTimeMs: Number((toAudioMs(bar.timeMs) - videoStartAudioMs).toFixed(3)),
    videoEndTimeMs: Number((toAudioMs(bar.endTimeMs) - videoStartAudioMs).toFixed(3)),
  })),
  notes: baseCue.notes.map((n) => {
    const vStart = toAudioMs(n.timeMs) - videoStartAudioMs;
    const vEnd = toAudioMs(n.endTimeMs) - videoStartAudioMs;
    return {
      ...n,
      videoTimeMs: Number(vStart.toFixed(3)),
      videoEndTimeMs: Number(vEnd.toFixed(3)),
      videoDurationMs: Number(Math.max(20, vEnd - vStart).toFixed(3)),
      ...(n.link
        ? {
          link: {
            ...n.link,
            videoTargetTimeMs: Number((toAudioMs(n.link.targetTimeMs) - videoStartAudioMs).toFixed(3)),
          },
        }
        : {}),
    };
  }),
};

const cuePath = path.join(absOut, 'cue-sheet.json');
fs.writeFileSync(cuePath, JSON.stringify(enrichedCue, null, 2));

let audioPath: string | null = null;
let syncedWavPath: string | null = null;
let envelopePath: string | null = null;
const rawAudio: Uint8Array | undefined = raw.backingTrack?.rawAudioFile;
if (rawAudio && rawAudio.length > 0) {
  const ext = detectAudioExtension(rawAudio);
  audioPath = path.join(absOut, `backing.${ext}`);
  fs.writeFileSync(audioPath, rawAudio);

  syncedWavPath = path.join(absOut, 'backing-synced.wav');
  const startSec = (videoStartAudioMs / 1000).toFixed(4);
  const durSec = (videoDurationMs / 1000).toFixed(4);
  const fadeOutStart = Math.max(0, videoDurationMs / 1000 - 0.8).toFixed(4);
  execFileSync('ffmpeg', [
    '-y',
    '-ss', startSec,
    '-t', durSec,
    '-i', audioPath,
    '-af', `afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutStart}:d=0.75`,
    '-ar', '48000',
    '-ac', '2',
    syncedWavPath,
  ], { stdio: 'ignore' });

  if (ext === 'wav') {
    const wav = decodePcmWav(rawAudio);
    if (wav) {
      const env = buildAudioEnvelope(wav, fps, videoStartAudioMs, videoDurationMs);
      envelopePath = path.join(absOut, 'audio-envelope.json');
      fs.writeFileSync(envelopePath, JSON.stringify(env));
    }
  }
}

console.log(JSON.stringify({
  cuePath,
  audioPath,
  syncedWavPath,
  envelopePath,
  track: track.info.name,
  notes: track.notes.length,
  videoDurationMs: Number(videoDurationMs.toFixed(1)),
  frameCount: enrichedCue.sync.frameCount,
  fps,
}, null, 2));
