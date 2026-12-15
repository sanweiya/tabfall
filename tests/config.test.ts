import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TABFALL_CONFIG_SCHEMA,
  buildTabfallConfig,
  normalizeProjectSettings,
  parseTabfallConfig,
  serializeTabfallConfig,
} from '../core/config';
import { DEFAULT_SETTINGS, type ProjectSettings } from '../core/types';

test('config export and import round-trip reproduces identical ProjectSettings', () => {
  const custom: ProjectSettings = {
    layout: {
      ...DEFAULT_SETTINGS.layout,
      orientation: 'horizontal',
      spacing: 'beat',
      pxPerBeat: 260,
      hitLineRatio: 0.78,
      noteScale: 1.2,
      smoothing: 0.45,
      lookahead: 'conservative',
    },
    appearance: {
      ...DEFAULT_SETTINGS.appearance,
      preset: 'webgl-cinema',
      renderEngine: 'webgl',
      webglBloom: 1.15,
      webglCameraTilt: 0.42,
      webglChromatic: 0.2,
      webglFluid: 1.1,
      webglEffectScale: 0.9,
      webglParticleDensity: 1.35,
      backgroundMode: 'transparent',
      backgroundImage: 'data:image/png;base64,SHOULD_NOT_EXPORT',
      noteColorMode: 'key',
      hitEffect: 'phigros',
      effectIntensity: 1.05,
      showTitle: false,
      showWatermark: false,
    },
    video: {
      width: 2560,
      height: 1440,
      fps: 60,
      container: 'png-tar',
      quality: 'high',
      includeAudio: false,
      filename: 'old-song-name',
    },
  };

  const json = serializeTabfallConfig(custom, {
    name: '如果爱 - WebGL2 电影感',
    exportedAt: '2026-12-15T00:00:00.000Z',
  });
  const raw = JSON.parse(json);
  assert.equal(raw.schema, TABFALL_CONFIG_SCHEMA);
  assert.equal(raw.summary.renderEngine, 'webgl');
  assert.equal(raw.summary.orientation, 'horizontal');
  assert.equal(raw.summary.resolution, '2560x1440');
  assert.equal(raw.summary.container, 'png-tar');

  const parsed = parseTabfallConfig(json);
  assert.equal(parsed.name, '如果爱 - WebGL2 电影感');
  assert.equal(parsed.warnings.length, 0);
  // Session-only backgroundImage and song-specific filename are stripped on export.
  assert.equal(parsed.settings.appearance.backgroundImage, null);
  assert.equal(parsed.settings.video.filename, '');
  assert.deepEqual(parsed.settings.layout, custom.layout);
  assert.deepEqual(parsed.settings.appearance, { ...custom.appearance, backgroundImage: null });
  assert.deepEqual(parsed.settings.video, { ...custom.video, filename: '' });
});

test('config import accepts partial raw ProjectSettings, migrates legacy fields, and clamps bounds', () => {
  const partial = JSON.stringify({
    layout: { orientation: 'horizontal', pxPerSecond: 99999 },
    appearance: { renderEngine: 'webgl', noteColorMode: 'accent', webglBloom: 99 },
    video: { width: 1921, height: 100, fps: 60 },
  });
  const { settings } = parseTabfallConfig(partial);
  assert.equal(settings.layout.orientation, 'horizontal');
  assert.equal(settings.layout.pxPerSecond, 2400);
  assert.equal(settings.appearance.renderEngine, 'webgl');
  assert.equal(settings.appearance.noteColorMode, 'uniform');
  assert.equal(settings.appearance.webglBloom, 2);
  // Dimensions are forced to even integers within [320, 4096].
  assert.equal(settings.video.width % 2, 0);
  assert.equal(settings.video.height, 320);
});

test('config import rejects invalid JSON, empty objects, and cue-sheet files', () => {
  assert.throws(() => parseTabfallConfig('{bad json'), /JSON/);
  assert.throws(() => parseTabfallConfig('{}'), /layout、appearance 或 video/);
  assert.throws(
    () => parseTabfallConfig(JSON.stringify({ schema: 'tabfall.cuesheet.v1', notes: [] })),
    /时间轴文件/,
  );

  // buildTabfallConfig + normalizeProjectSettings are defensive on non-object input.
  const fallback = normalizeProjectSettings(null);
  assert.deepEqual(fallback, buildTabfallConfig(DEFAULT_SETTINGS).settings);
});
