import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as alphaTab from '@coderline/alphatab';
import { computeExportFrameTime } from '../core/export-video';
import { parseScore } from '../core/score-data';
import { buildCueSheet, packTarArchive } from '../core/cue-sheet';
import {
  bendDeflectionPx,
  computeGeometry,
  formatBendLabel,
  keySignatureLabel,
  laneNoteColor,
  mapNotePos,
  noteHitPoint,
  sampleBendValue,
  visibleBeatGuideTickRange,
} from '../core/render/lane';
import { HitEffects } from '../core/render/effects';
import { APPEARANCE_PRESETS, DEFAULT_SETTINGS } from '../core/types';
import { buildNoteDensity } from '../src/storage';
import type { LaneNote, TrackScore } from '../core/types';

test('export outro advances laneTime smoothly past audioSpanMs without double-subtracting leadInMs', () => {
  const leadInMs = 2000;
  const audioSpanMs = 10_000;
  const scoreAtClock = (clockMs: number) => Math.min(audioSpanMs, Math.max(0, clockMs));

  // Frame 0: start of pre-roll (-2000 ms)
  const start = computeExportFrameTime(0, 60, leadInMs, audioSpanMs, scoreAtClock);
  assert.equal(start.clockMs, -2000);
  assert.equal(start.scoreTime, 0);
  assert.equal(start.laneTime, -2000);

  // Mid-song: t = 5000 ms (3000 ms into audio)
  const mid = computeExportFrameTime(300, 60, leadInMs, audioSpanMs, scoreAtClock);
  assert.equal(mid.clockMs, 3000);
  assert.equal(mid.scoreTime, 3000);
  assert.equal(mid.laneTime, 3000);

  // Outro: t = 12500 ms (500 ms into outro, which is < leadInMs!)
  const outro = computeExportFrameTime(750, 60, leadInMs, audioSpanMs, scoreAtClock);
  assert.equal(outro.clockMs, 10_500);
  assert.equal(outro.scoreTime, 10_000);
  assert.equal(outro.laneTime, 10_500, 'outro must keep scrolling instead of freezing at 10000 ms');
});

test('beat guide tick range spans from bottom of hit zone to top of canvas', () => {
  const visualTick = 9800;
  const hitY = 864;
  const minY = -120;
  const maxY = 912;
  const pxPerTick = 150 / 960;

  const { first, last, step } = visibleBeatGuideTickRange(visualTick, hitY, minY, maxY, pxPerTick);
  assert.equal(first, 9600, `first tick (${first}) should capture the half-beat below visualTick`);
  assert.ok(last > visualTick + 5000, `last tick (${last}) should cover the full upper lane`);

  // Verify screen Y for every generated tick lands inside [minY, maxY] and reaches near top.
  let minSeenY = Infinity;
  let maxSeenY = -Infinity;
  for (let tick = first; tick <= last; tick += step) {
    const y = hitY - (tick - visualTick) * pxPerTick;
    if (y >= minY && y <= maxY) {
      if (y < minSeenY) minSeenY = y;
      if (y > maxSeenY) maxSeenY = y;
    }
  }
  assert.ok(minSeenY < 0, `guides must reach top of frame (minSeenY=${minSeenY})`);
  assert.ok(maxSeenY > hitY, `guides must reach past hit line (maxSeenY=${maxSeenY})`);
});

test('every appearance preset explicitly declares backgroundMode', () => {
  assert.ok(APPEARANCE_PRESETS.length >= 6);
  for (const preset of APPEARANCE_PRESETS) {
    assert.ok(
      preset.patch.backgroundMode === 'gradient'
      || preset.patch.backgroundMode === 'black'
      || preset.patch.backgroundMode === 'transparent',
      `preset ${preset.id} must declare backgroundMode`,
    );
  }
  const paper = APPEARANCE_PRESETS.find((p) => p.id === 'paper');
  const pureBlack = APPEARANCE_PRESETS.find((p) => p.id === 'pure-black');
  assert.equal(paper?.patch.backgroundMode, 'gradient');
  assert.equal(pureBlack?.patch.backgroundMode, 'black');
});

test('buildNoteDensity produces normalized buckets across song duration', () => {
  const sampleNotes: LaneNote[] = [
    { id: 1, tick: 0, endTick: 240, timeMs: 100, endTimeMs: 300, durationMs: 200, string: 1, fret: 0, text: '0', velocity: 0.8, barIndex: 0, beatIndex: 0, voiceIndex: 0, keySignature: 0, keySignatureType: 0, occurrence: 1, chordSize: 1, tags: [], tieCount: 0 },
    { id: 2, tick: 240, endTick: 480, timeMs: 200, endTimeMs: 400, durationMs: 200, string: 2, fret: 2, text: '2', velocity: 0.8, barIndex: 0, beatIndex: 1, voiceIndex: 0, keySignature: 0, keySignatureType: 0, occurrence: 1, chordSize: 1, tags: [], tieCount: 0 },
    { id: 3, tick: 480, endTick: 720, timeMs: 5500, endTimeMs: 5700, durationMs: 200, string: 3, fret: 5, text: '5', velocity: 0.8, barIndex: 1, beatIndex: 0, voiceIndex: 0, keySignature: 0, keySignatureType: 0, occurrence: 1, chordSize: 1, tags: [], tieCount: 0 },
  ];
  const density = buildNoteDensity(sampleNotes, 10_000, 10);
  assert.equal(density.length, 10);
  assert.equal(density[0], 1, 'densest bucket is normalized to 1');
  assert.ok(density[5] > 0 && density[5] < 1, 'half-density bucket is strictly between 0 and 1');
  assert.equal(density[9], 0, 'empty bucket is 0');
  assert.deepEqual(buildNoteDensity([], 10_000, 10), []);
});

test('multi-voice GP notes parse voiceIndex and color distinctly in voice mode', () => {
  const tex = String.raw`\track "Guitar" \staff \voice :4 5.1 7.1 8.1 10.1 | \voice :2 0.6 3.6 |`;
  const imp = new alphaTab.importer.AlphaTexImporter();
  imp.initFromString(tex, new alphaTab.Settings());
  const loaded = parseScore(imp.readScore(), { tex });
  const notes = loaded.tracks[0].notes;
  const v0 = notes.find((n) => n.voiceIndex === 0);
  const v1 = notes.find((n) => n.voiceIndex === 1);
  assert.ok(v0 && v1, 'both upper voice (0) and lower voice (1) are parsed');

  const voiceApp = { ...DEFAULT_SETTINGS.appearance, noteColorMode: 'voice' as const };
  assert.notEqual(laneNoteColor(v0!, voiceApp), laneNoteColor(v1!, voiceApp), 'upper and lower voices get distinct colors');

  const uniformApp = { ...DEFAULT_SETTINGS.appearance, noteColorMode: 'uniform' as const };
  assert.equal(laneNoteColor(v0!, uniformApp), uniformApp.accent);
  assert.equal(laneNoteColor(v1!, uniformApp), uniformApp.accent);
});

test('key signature modulations parse per bar and shift note colors in key mode', () => {
  const tex = String.raw`. \ks C :2 0.6 2.5 | \ks G :2 3.6 5.5 | \ks D :2 2.4 4.3 | \ks Aminor :2 0.5 2.4 |`;
  const imp = new alphaTab.importer.AlphaTexImporter();
  imp.initFromString(tex, new alphaTab.Settings());
  const loaded = parseScore(imp.readScore(), { tex });
  const notes = loaded.tracks[0].notes;
  const cNote = notes.find((n) => n.barIndex === 0);
  const gNote = notes.find((n) => n.barIndex === 1);
  const dNote = notes.find((n) => n.barIndex === 2);
  const amNote = notes.find((n) => n.barIndex === 3);
  assert.ok(cNote && gNote && dNote && amNote);
  assert.equal(keySignatureLabel(cNote!.keySignature, cNote!.keySignatureType), 'C');
  assert.equal(keySignatureLabel(gNote!.keySignature, gNote!.keySignatureType), 'G');
  assert.equal(keySignatureLabel(dNote!.keySignature, dNote!.keySignatureType), 'D');
  assert.equal(keySignatureLabel(amNote!.keySignature, amNote!.keySignatureType), 'Am');

  const keyApp = { ...DEFAULT_SETTINGS.appearance, noteColorMode: 'key' as const };
  const colors = [cNote!, gNote!, dNote!, amNote!].map((n) => laneNoteColor(n, keyApp));
  for (const col of colors) assert.match(col, /^#[0-9a-f]{6}$/i, `valid hex color (${col})`);
  assert.equal(new Set(colors).size, 4, 'all 4 key signatures map to distinct colors');
});

test('horizontal orientation mirrors traditional guitar tab (high E on top, scrolling right-to-left)', () => {
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings.layout.orientation = 'horizontal';
  const track: TrackScore = {
    info: {
      index: 0, name: 'Guitar', instrument: 'Standard', stringCount: 6,
      tuning: [64, 59, 55, 50, 45, 40], noteCount: 2, isPercussion: false, isStringed: true,
    },
    notes: [],
  };
  const geometry = computeGeometry(1920, 1080, track, settings);
  assert.equal(geometry.orientation, 'horizontal');
  // alphaTab string 6 (index 5) is High E -> top of traditional tab (smaller Y)
  assert.ok(geometry.stringYs[5] < geometry.stringYs[0], 'high E sits above low E in horizontal mode');
  assert.ok(geometry.hitX > 0 && geometry.hitX < 1920 * 0.4, 'stationary judgement line sits on the left');

  const frame = {
    clockMs: 0, visualTick: 0, visualMs: 0, scoreDurationMs: 10_000,
    leadInMs: 0, combo: 0, playing: false,
  };
  const futureNote: LaneNote = {
    id: 1, tick: 960, endTick: 1920, timeMs: 500, endTimeMs: 1000, durationMs: 500,
    string: 6, fret: 5, text: '5', velocity: 0.8, barIndex: 0, beatIndex: 1,
    voiceIndex: 0, keySignature: 0, keySignatureType: 0, occurrence: 1, chordSize: 1, tags: [], tieCount: 0,
  };
  const pos = mapNotePos(futureNote, settings, frame, geometry);
  assert.ok(pos.x > geometry.hitX, 'future note approaches from the right');
  assert.ok(pos.endX > pos.x, 'hold tail trails to the right');
  assert.equal(pos.y, geometry.stringYs[5], 'string 6 lands on top line');

  const hitPt = noteHitPoint(geometry, 6);
  assert.equal(hitPt.x, geometry.hitX);
  assert.equal(hitPt.y, geometry.stringYs[5]);
});

test('phigros hit effect scales linearly with canvas unit across preview and export resolutions', () => {
  const measureAtUnit = (unit: number) => {
    const effects = new HitEffects();
    effects.spawn(500 * unit, 800 * unit, '#3ee8ff', '#ff5cc8', 1000, 'phigros', 0.8, 0.7);
    const arcs: number[] = [];
    const rects: number[] = [];
    const fakeCtx = {
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      fill() {},
      stroke() {},
      fillRect() {},
      drawImage() {},
      arc(_x: number, _y: number, r: number) { arcs.push(r); },
      strokeRect(_x: number, _y: number, w: number) { rects.push(w); },
      globalCompositeOperation: 'source-over',
      lineJoin: 'miter',
      lineCap: 'butt',
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D;
    effects.draw(fakeCtx, 1200, { unit, hitY: 800 * unit, hitX: 500 * unit, orientation: 'vertical' });
    return { haloR: arcs[0], discR: arcs[1], arcR: arcs[2], squareW: rects[0] };
  };

  const preview = measureAtUnit(0.5);
  const fullHd = measureAtUnit(1.0);
  const uhd4k = measureAtUnit(2.0);

  assert.ok(Math.abs(preview.haloR / fullHd.haloR - 0.5) < 1e-6, 'preview halo radius scales 1:1 with unit');
  assert.ok(Math.abs(uhd4k.haloR / fullHd.haloR - 2.0) < 1e-6, '4K halo radius scales 1:1 with unit');
  assert.ok(Math.abs(preview.squareW / fullHd.squareW - 0.5) < 1e-6, 'preview square scales 1:1 with unit');
  assert.ok(Math.abs(uhd4k.squareW / fullHd.squareW - 2.0) < 1e-6, '4K square scales 1:1 with unit');
  assert.ok(Math.abs(preview.arcR / fullHd.arcR - 0.5) < 1e-6, 'preview arc scales 1:1 with unit');
});

test('high scroll speeds up to 2400 px/s and 720 px/beat are preserved by computeGeometry', () => {
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings.layout.pxPerSecond = 2400;
  settings.layout.pxPerBeat = 720;
  const track: TrackScore = {
    info: {
      index: 0, name: 'Guitar', instrument: 'Standard', stringCount: 6,
      tuning: [64, 59, 55, 50, 45, 40], noteCount: 0, isPercussion: false, isStringed: true,
    },
    notes: [],
  };
  const g1080 = computeGeometry(1920, 1080, track, settings);
  assert.ok(Math.abs(g1080.pxPerMs - 2.4) < 1e-6, '2400 px/s maps to 2.4 px/ms at 1080p');
  assert.ok(Math.abs(g1080.pxPerTick * 960 - 720) < 1e-6, '720 px/beat maps to 720 px per quarter note');

  const g4k = computeGeometry(3840, 2160, track, settings);
  assert.ok(Math.abs(g4k.unit - 2.0) < 1e-6, '4K canvas unit is 2.0');
  assert.ok(Math.abs(g4k.pxPerMs - 4.8) < 1e-6, '4K pxPerMs scales linearly with unit');
});

test('HUD items default to off and theme presets do not turn HUD back on', () => {
  const a = DEFAULT_SETTINGS.appearance;
  assert.equal(a.showTitle, false);
  assert.equal(a.showArtist, false);
  assert.equal(a.showMeta, false);
  assert.equal(a.showProgress, false);
  assert.equal(a.showWatermark, false);
  assert.equal(a.combo, false);
  assert.equal(a.showBendEffects, true);

  for (const preset of APPEARANCE_PRESETS) {
    assert.equal(preset.patch.showTitle, undefined, `${preset.id} must not re-enable showTitle`);
    assert.equal(preset.patch.showArtist, undefined, `${preset.id} must not re-enable showArtist`);
    assert.equal(preset.patch.showMeta, undefined, `${preset.id} must not re-enable showMeta`);
    assert.equal(preset.patch.showProgress, undefined, `${preset.id} must not re-enable showProgress`);
    assert.equal(preset.patch.showWatermark, undefined, `${preset.id} must not re-enable showWatermark`);
    assert.equal(preset.patch.combo, undefined, `${preset.id} must not re-enable combo`);
  }
});

test('score parser normalizes single, bend-release, pre-bend, and tied bend contours', () => {
  const tex = String.raw`\tempo 120 .
:4 7.3{b (0 4 8)} 7.3{b (0 4 4 0)} 7.3{b (4 4)} |
:4 7.3{b (0 4)} 7.3{t b (4 4)} 7.3{t b (4 0)} 5.3 |`;
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  const loaded = parseScore(importer.readScore(), { tex });
  const notes = loaded.tracks[0].notes;
  assert.equal(notes.length, 5, 'tied bend merges into one note event');

  // 1. Simple 2-step bend (0 -> 8)
  assert.ok(notes[0].bendPoints && notes[0].bendPoints.length >= 2);
  assert.equal(notes[0].bendPoints![0].value, 0);
  assert.equal(notes[0].bendPoints![notes[0].bendPoints!.length - 1].value, 8);

  // 2. Bend & release (0 -> 4 -> 4 -> 0)
  const br = notes[1].bendPoints!;
  assert.ok(br && br.length >= 4);
  assert.equal(br[0].value, 0);
  assert.equal(sampleBendValue(br, 0.5), 4);
  assert.equal(br[br.length - 1].value, 0);

  // 3. Pre-bend hold (4 -> 4)
  const pre = notes[2].bendPoints!;
  assert.ok(pre && pre.length >= 2);
  assert.equal(sampleBendValue(pre, 0), 4);
  assert.equal(sampleBendValue(pre, 1), 4);

  // 4. Tied 3-beat bend -> hold -> release
  const tied = notes[3];
  assert.equal(tied.tieCount, 2);
  assert.ok(tied.tags.includes('bend'));
  assert.ok(tied.bendPoints && tied.bendPoints.length >= 4);
  assert.equal(sampleBendValue(tied.bendPoints!, 0), 0);
  assert.ok(Math.abs(sampleBendValue(tied.bendPoints!, 0.5) - 4) < 1e-3);
  assert.equal(sampleBendValue(tied.bendPoints!, 1), 0);

  // 5. Normal note has no bendPoints
  assert.equal(notes[4].bendPoints, undefined);
});

test('bend sampling, labels, and orientation-aware deflection math are monotone and bounded', () => {
  const curve = [{ t: 0, value: 0 }, { t: 1, value: 4 }];
  assert.equal(sampleBendValue(curve, 0), 0);
  assert.ok(Math.abs(sampleBendValue(curve, 0.5) - 2) < 1e-6);
  assert.equal(sampleBendValue(curve, 1), 4);
  assert.ok(sampleBendValue(curve, 0.25) < sampleBendValue(curve, 0.5));
  assert.ok(sampleBendValue(curve, 0.75) > sampleBendValue(curve, 0.5));

  assert.equal(formatBendLabel(0), '');
  assert.equal(formatBendLabel(2), '½');
  assert.equal(formatBendLabel(4), 'Full');
  assert.equal(formatBendLabel(6), '1½');
  assert.equal(formatBendLabel(8), '2');

  const track: TrackScore = {
    info: { index: 0, name: 'Guitar', instrument: 'Guitar', stringCount: 6, tuning: [40, 45, 50, 55, 59, 64], noteCount: 0, isPercussion: false, isStringed: true },
    notes: [],
  };
  const vSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  vSettings.layout.orientation = 'vertical';
  vSettings.appearance.stringOrder = 'high-right';
  const vGeom = computeGeometry(1920, 1080, track, vSettings);
  const half = bendDeflectionPx(2, vGeom, vSettings.appearance);
  const full = bendDeflectionPx(4, vGeom, vSettings.appearance);
  const dbl = bendDeflectionPx(8, vGeom, vSettings.appearance);
  assert.ok(half > 0 && full > half && dbl > full, 'vertical high-right bends positively and monotonically');
  assert.ok(dbl <= vGeom.gap * 1.19, 'deflection stays bounded within lane margin');

  vSettings.appearance.stringOrder = 'high-left';
  const leftFull = bendDeflectionPx(4, vGeom, vSettings.appearance);
  assert.ok(Math.abs(leftFull + full) < 1e-6, 'vertical high-left mirrors bend direction');

  const hSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  hSettings.layout.orientation = 'horizontal';
  const hGeom = computeGeometry(1920, 1080, track, hSettings);
  const hFull = bendDeflectionPx(4, hGeom, hSettings.appearance);
  assert.ok(hFull < 0, 'horizontal traditional tab bends upward (-Y)');
});

test('cue-sheet JSON builder and POSIX TAR packer emit valid, deterministic outputs', () => {
  const raw = alphaTab.importer.ScoreLoader.loadAlphaTex('\\tempo 90 . 7.3{b (0 4)} 9.3.4 | 5.2.2');
  const loaded = parseScore(raw, { fileName: 'unit.tex' });
  const track = loaded.tracks[0];
  const cue = buildCueSheet(loaded, track, { leadInSec: 1.5, outroSec: 1 });
  assert.equal(cue.schema, 'tabfall.cuesheet.v1');
  assert.equal(cue.fileName, 'unit.tex');
  assert.equal(cue.timing.leadInSec, 1.5);
  assert.equal(cue.timing.initialBpm, 90);
  assert.equal(cue.notes.length, track.notes.length);
  assert.ok(cue.notes[0].bendPoints && cue.notes[0].bendPoints.length >= 2);
  assert.ok(cue.bars.length >= 1);

  const payload = new TextEncoder().encode('hello tabfall alpha');
  const tar = packTarArchive([{ name: 'frames/frame_00001.png', data: payload }]);
  assert.equal(tar.byteLength, 512 + 512 + 1024);
  const magic = new TextDecoder().decode(tar.subarray(257, 262));
  assert.equal(magic, 'ustar');
  const extracted = new TextDecoder().decode(tar.subarray(512, 512 + payload.byteLength));
  assert.equal(extracted, 'hello tabfall alpha');
});

test('WebGL2 cinema and transparent overlay presets stay HUD-off and valid', () => {
  assert.equal(DEFAULT_SETTINGS.appearance.renderEngine, 'canvas2d');
  const cinema = APPEARANCE_PRESETS.find((p) => p.id === 'cinema-amber');
  const overlay = APPEARANCE_PRESETS.find((p) => p.id === 'alpha-overlay');
  assert.ok(cinema && cinema.patch.renderEngine === 'webgl');
  assert.ok(overlay && overlay.patch.renderEngine === 'webgl' && overlay.patch.backgroundMode === 'transparent');
  for (const preset of [cinema, overlay]) {
    assert.equal('showTitle' in preset.patch, false);
    assert.equal('combo' in preset.patch, false);
  }
});
