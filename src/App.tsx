import * as React from 'react';
import { parseTabfallConfig, serializeTabfallConfig } from '../core/config';
import { LaneEngine } from '../core/engine';
import { estimateExportDurationMs } from '../core/export-video';
import { DEMO_TEX } from '../core/demo';
import {
  APPEARANCE_PRESETS,
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  RESOLUTIONS,
  type AppStatus,
  type AppearanceSettings,
  type LayoutSettings,
  type LoadedScore,
  type ProjectSettings,
  type VideoSettings,
} from '../core/types';
import { EffectsPanel, LayoutPanel, LookPanel, VideoPanel } from './panels';
import { Icons, Select, TextInput, Toggle } from './ui/controls';
import {
  buildNoteDensity,
  formatBytes,
  formatClock,
  formatResolution,
  loadScoreCardCollapsed,
  loadSettings,
  loadSidebarCollapsed,
  resolutionId,
  saveScoreCardCollapsed,
  saveSettings,
  saveSidebarCollapsed,
} from './storage';

type PanelTab = 'layout' | 'look' | 'effects' | 'video';

interface ToastState {
  kind: 'info' | 'error' | 'success';
  text: string;
}

interface ExportUi {
  status: 'idle' | 'running' | 'done' | 'error';
  progress: number;
  phase: 'audio' | 'video' | 'finalize' | '';
  error: string;
  warning: string;
  url: string;
  name: string;
  size: number;
}

const IDLE_EXPORT: ExportUi = {
  status: 'idle', progress: 0, phase: '', error: '', warning: '', url: '', name: '', size: 0,
};

const TABS: Array<{ id: PanelTab; label: string; icon: React.ReactNode }> = [
  { id: 'layout', label: '布局', icon: Icons.layout },
  { id: 'look', label: '外观', icon: Icons.palette },
  { id: 'effects', label: '动效', icon: Icons.spark },
  { id: 'video', label: '导出', icon: Icons.video },
];

const QUICK_ASPECTS = [
  { label: '16:9', width: 1920, height: 1080 },
  { label: '9:16', width: 1080, height: 1920 },
  { label: '1:1', width: 1080, height: 1080 },
  { label: '4:5', width: 1080, height: 1350 },
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeName(value: string): string {
  return value.replace(/[\\/:*?"<>|]+/g, '').trim();
}

function ScoreCard(props: {
  loaded: LoadedScore | null;
  trackIndex: number;
  fileName: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onTrack: (index: number) => void;
  onSeek: (ms: number) => void;
  status: AppStatus;
}): React.ReactElement {
  const { loaded } = props;
  if (!loaded) {
    return (
      <div className="tf-score-card is-empty">
        <div className="tf-score-empty-icon">{Icons.music}</div>
        <div>
          <strong>还没有载入曲谱</strong>
          <p>拖入 Guitar Pro / MusicXML 文件，或先播放示例。</p>
        </div>
      </div>
    );
  }
  const track = loaded.tracks.find((entry) => entry.info.index === props.trackIndex);
  const noteCount = track?.notes.length ?? 0;
  const title = loaded.meta.title || '未命名曲谱';
  const backingPill = (
    <span className={`tf-pill ${loaded.meta.hasBackingTrack ? 'is-good' : ''}`}>
      {loaded.meta.hasBackingTrack ? '内置伴奏' : '合成音轨'}
    </span>
  );
  if (props.collapsed) {
    return (
      <button
        type="button"
        className="tf-score-card is-collapsed"
        onClick={props.onToggleCollapsed}
        aria-expanded={false}
        aria-controls="tf-score-body"
        aria-label={`展开曲谱信息：${title}`}
        title="展开曲谱信息"
      >
        {backingPill}
        <span className="tf-score-collapsed-title">{title}</span>
        <span className="tf-score-collapsed-meta">
          {Math.round(loaded.meta.tempo)} BPM · {formatClock(loaded.meta.durationMs)}
        </span>
        <span className="tf-score-chevron" aria-hidden="true">{Icons.chevron}</span>
      </button>
    );
  }
  return (
    <div className="tf-score-card">
      <div className="tf-score-head">
        <div className="tf-score-kicker">
          {backingPill}
          <span className="tf-score-file" title={props.fileName}>{props.fileName || '未命名曲谱'}</span>
        </div>
        <button
          type="button"
          className="tf-score-toggle"
          onClick={props.onToggleCollapsed}
          aria-expanded={true}
          aria-controls="tf-score-body"
          aria-label="折叠曲谱信息"
          title="折叠曲谱信息，给参数腾出空间"
        >
          <span className="tf-score-chevron is-open" aria-hidden="true">{Icons.chevron}</span>
        </button>
      </div>
      <div className="tf-score-body" id="tf-score-body">
        <div className="tf-score-title-row">
          <div className="tf-score-titles">
            <h2>{title}</h2>
            <p className="tf-score-artist">{loaded.meta.artist || '未知艺术家'}{loaded.meta.album ? ` · ${loaded.meta.album}` : ''}</p>
          </div>
        </div>
        <div className="tf-score-stats">
          <span><b>{Math.round(loaded.meta.tempo)}</b> BPM</span>
          <span><b>{loaded.meta.barCount}</b> 小节</span>
          <span><b>{formatClock(loaded.meta.durationMs)}</b> 时长</span>
          <span><b>{noteCount.toLocaleString()}</b> 音符</span>
        </div>
        <Select
          label="轨道"
          value={props.trackIndex}
          options={loaded.meta.tracks.map((trackInfo) => {
            const lane = loaded.tracks.find((entry) => entry.info.index === trackInfo.index);
            const first = lane?.notes[0]?.timeMs ?? 0;
            const firstLabel = first > 5000 ? ` · ${formatClock(first)} 起` : '';
            return {
              value: trackInfo.index,
              label: `${trackInfo.name}${trackInfo.isStringed ? ` · ${trackInfo.stringCount} 弦` : ' · 非弦乐'} · ${lane?.notes.length ?? 0} 音${firstLabel}`,
            };
          })}
          onChange={props.onTrack}
        />
        {track && track.notes.length > 0 && track.notes[0].timeMs > 3000 && (
          <button
            type="button"
            className="tf-jump"
            onClick={() => props.onSeek(Math.max(0, track.notes[0].timeMs - 1200))}
          >
            <span>{Icons.play}</span>
            跳到首音 · {formatClock(track.notes[0].timeMs)}
          </button>
        )}
        {track && !track.info.isStringed && (
          <p className="tf-hint is-warn">这个轨道不是弦乐器，仍会按单弦投影显示，建议换用吉他 / 贝斯轨道。</p>
        )}
      </div>
    </div>
  );
}

function StageOverlay(props: {
  status: AppStatus;
  loaded: LoadedScore | null;
  ready: boolean;
  onOpen: () => void;
}): React.ReactElement | null {
  if (props.loaded && props.status.kind !== 'error') return null;
  if (props.status.kind === 'loading') {
    return (
      <div className="tf-stage-overlay">
        <span className="tf-spinner" aria-hidden="true" />
        <strong>{props.status.message || '正在解析曲谱…'}</strong>
        <p>alphaTab 正在读取文件与节奏信息</p>
      </div>
    );
  }
  if (props.status.kind === 'error') {
    return (
      <div className="tf-stage-overlay is-error">
        <strong>曲谱加载失败</strong>
        <p>{props.status.message}</p>
        <button type="button" className="tf-btn is-ghost" onClick={props.onOpen}>{Icons.upload} 换一个文件</button>
      </div>
    );
  }
  return (
    <div className="tf-stage-overlay">
      <span className="tf-stage-orb">{Icons.music}</span>
      <strong>把曲谱拖进来</strong>
      <p>支持 Guitar Pro 3–8、MusicXML、alphaTex</p>
      <button type="button" className="tf-btn is-primary" onClick={props.onOpen}>{Icons.upload} 选择文件</button>
    </div>
  );
}

function ExportDialog(props: {
  open: boolean;
  settings: ProjectSettings;
  loaded: LoadedScore | null;
  durationMs: number;
  state: ExportUi;
  onClose: () => void;
  onVideo: (patch: Partial<VideoSettings>) => void;
  onStart: () => void;
  onCancel: () => void;
  onDownload: () => void;
}): React.ReactElement | null {
  const { settings, loaded, state } = props;
  if (!props.open) return null;
  const video = settings.video;
  const appearance = settings.appearance;
  const totalMs = loaded
    ? estimateExportDurationMs(loaded, settings.layout.leadInSec * 1000, settings.layout.outroSec * 1000)
    : props.durationMs + settings.layout.leadInSec * 1000 + settings.layout.outroSec * 1000;
  const running = state.status === 'running';
  const currentResolution = resolutionId(video.width, video.height);
  const close = () => { if (!running) props.onClose(); };
  const thumbBg = appearance.backgroundMode === 'black'
    ? '#000000'
    : `linear-gradient(150deg, ${appearance.backgroundTop}, ${appearance.backgroundBottom})`;

  return (
    <div className="tf-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="tf-modal" role="dialog" aria-modal="true" aria-label="导出视频">
        <header className="tf-modal-head">
          <div>
            <span className="tf-kicker">OFFLINE RENDER</span>
            <h2>{state.status === 'done' ? '视频已生成' : '导出视频'}</h2>
          </div>
          <button type="button" className="tf-icon-btn" onClick={close} disabled={running} aria-label="关闭">{Icons.close}</button>
        </header>

        {state.status === 'running' ? (
          <div className="tf-export-progress">
            <div className="tf-export-ring" style={{ '--p': `${state.progress}%` } as React.CSSProperties}>
              <span>{Math.round(state.progress)}%</span>
            </div>
            <div className="tf-export-progress-text">
              <strong>{state.phase === 'audio' ? '正在渲染音轨' : state.phase === 'video' ? '正在逐帧绘制' : '正在封装文件'}</strong>
              <p>
                {state.phase === 'audio'
                  ? 'alphaTab 正在离线合成音频 / 解码内置伴奏。'
                  : state.phase === 'video'
                    ? '音游谱面逐帧渲染，不会录屏；导出期间请保持标签页开启。'
                    : 'WebCodecs 正在写入容器索引。'}
              </p>
              <div className="tf-progress-track"><span style={{ width: `${state.progress}%` }} /></div>
            </div>
            <button type="button" className="tf-btn is-ghost" onClick={props.onCancel}>取消导出</button>
          </div>
        ) : state.status === 'done' ? (
          <div className="tf-export-done">
            <div className="tf-done-mark">{Icons.download}</div>
            <h3>{state.name}</h3>
            <p>{formatBytes(state.size)} · 已自动开始下载</p>
            {state.warning && <p className="tf-warning">{state.warning}</p>}
            <div className="tf-modal-actions">
              <button type="button" className="tf-btn is-primary" onClick={props.onDownload}>{Icons.download} 再次下载</button>
              <button type="button" className="tf-btn is-ghost" onClick={props.onClose}>完成</button>
            </div>
          </div>
        ) : (
          <>
            <div className="tf-export-summary">
              <div
                className="tf-export-thumb"
                style={{
                  background: thumbBg,
                  borderColor: `${appearance.accent}44`,
                }}
              >
                <i className="tf-export-thumb-bar" style={{ background: appearance.accent }} />
                <span>{loaded ? (loaded.meta.title || 'Untitled') : 'No score'}</span>
                <small>{formatResolution(video.width, video.height)} · {video.fps} fps · {video.container.toUpperCase()}</small>
              </div>
              <div className="tf-export-facts">
                <span><b>{formatClock(totalMs)}</b> 成片时长</span>
                <span><b>{Math.ceil(totalMs / 1000 * video.fps).toLocaleString()}</b> 帧</span>
                <span><b>{video.includeAudio ? (loaded?.meta.hasBackingTrack ? '内置伴奏' : '合成音轨') : '静音'}</b> 声音</span>
              </div>
            </div>

            <div className="tf-modal-grid">
              <Select
                label="画幅"
                value={currentResolution}
                options={[
                  ...RESOLUTIONS.map((entry) => ({ value: entry.id, label: entry.label })),
                  { value: 'custom', label: '自定义（在导出面板调整）' },
                ]}
                onChange={(value) => {
                  if (value === 'custom') return;
                  const entry = RESOLUTIONS.find((resolution) => resolution.id === value);
                  if (entry) props.onVideo({ width: entry.width, height: entry.height });
                }}
                disabled={running}
              />
              <Select
                label="帧率"
                value={String(video.fps)}
                options={[
                  { value: '30', label: '30 fps' },
                  { value: '60', label: '60 fps' },
                ]}
                onChange={(value) => props.onVideo({ fps: Number(value) })}
                disabled={running}
              />
              <Select
                label="格式"
                value={video.container}
                options={[
                  { value: 'mp4', label: 'MP4 · H.264' },
                  { value: 'webm', label: 'WebM · VP9' },
                  { value: 'png-tar', label: 'PNG 透明序列 · .tar (RGBA)' },
                ]}
                onChange={(value) => props.onVideo({ container: value as VideoSettings['container'] })}
                disabled={running}
              />
              <Select
                label="质量"
                value={video.quality}
                options={[
                  { value: 'low', label: '流畅' },
                  { value: 'normal', label: '标准' },
                  { value: 'high', label: '高码率' },
                ]}
                onChange={(value) => props.onVideo({ quality: value as VideoSettings['quality'] })}
                disabled={running}
              />
            </div>
            <div className="tf-modal-grid">
              <TextInput
                label="文件名"
                value={video.filename}
                onChange={(value) => props.onVideo({ filename: value })}
                placeholder={loaded ? `${loaded.meta.title || 'tabfall'}` : 'tabfall'}
              />
              <div className="tf-modal-toggle">
                <Toggle label="包含音轨" checked={video.includeAudio} onChange={(value) => props.onVideo({ includeAudio: value })} />
                <p className="tf-hint">无内置伴奏时用 alphaTab 合成器离线渲染。</p>
              </div>
            </div>

            {video.container !== 'png-tar' && !('VideoEncoder' in window) && (
              <p className="tf-warning">当前浏览器不支持 WebCodecs 离线编码，请使用 Chrome / Edge 或 Firefox 130+（或改选 PNG 透明序列）。</p>
            )}
            {state.error && <p className="tf-warning is-error">{state.error}</p>}
            <p className="tf-hint">导出与预览共用同一渲染管线；非录屏，成片无 UI 遮挡与掉帧。</p>

            <div className="tf-modal-actions">
              <button type="button" className="tf-btn is-ghost" onClick={props.onClose}>取消</button>
              <button
                type="button"
                className="tf-btn is-primary"
                onClick={props.onStart}
                disabled={!loaded || (video.container !== 'png-tar' && !('VideoEncoder' in window))}
              >
                {Icons.download} 开始导出
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function App(): React.ReactElement {
  const [settings, setSettings] = React.useState<ProjectSettings>(() => loadSettings());
  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;
  const [loaded, setLoaded] = React.useState<LoadedScore | null>(null);
  const [trackIndex, setTrackIndex] = React.useState(0);
  const [status, setStatus] = React.useState<AppStatus>({ kind: 'empty' });
  const [playing, setPlaying] = React.useState(false);
  const [clock, setClock] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [ready, setReady] = React.useState(false);
  const [fileName, setFileName] = React.useState('');
  const [tab, setTab] = React.useState<PanelTab>('layout');
  const [toast, setToast] = React.useState<ToastState | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportState, setExportState] = React.useState<ExportUi>(IDLE_EXPORT);
  const [volume, setVolume] = React.useState(0.85);
  const [muted, setMuted] = React.useState(false);
  const [viewport, setViewport] = React.useState({ width: 0, height: 0 });
  const [scoreCardCollapsed, setScoreCardCollapsed] = React.useState(() => loadScoreCardCollapsed());
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(() => loadSidebarCollapsed());

  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const configInputRef = React.useRef<HTMLInputElement | null>(null);
  const engineRef = React.useRef<LaneEngine | null>(null);
  const cancelRef = React.useRef<boolean>(false);
  const toastTimer = React.useRef<number>(0);
  const dragDepth = React.useRef(0);

  const notify = React.useCallback((kind: ToastState['kind'], text: string) => {
    window.clearTimeout(toastTimer.current);
    setToast({ kind, text });
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const showStatus = React.useCallback((next: AppStatus) => setStatus(next), []);

  React.useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const engine = new LaneEngine(host, canvas, {
      assetBase: new URL('assets/', document.baseURI).href,
      settings: settingsRef.current,
      callbacks: {
        onStatus: (next) => {
          showStatus(next);
          if (next.kind === 'loading') {
            setLoaded(null);
            setDuration(0);
            setClock(0);
            setPlaying(false);
          }
        },
        onLoaded: (next, index) => {
          setLoaded(next);
          setFileName(next.fileName);
          setTrackIndex(index);
          setDuration(next.meta.durationMs);
          setClock(0);
          setPlaying(false);
          document.title = `${next.meta.title || 'Untitled'} · TABFALL`;
          window.setTimeout(() => notify('success', `已载入「${next.meta.title || next.fileName || '曲谱'}」`), 60);
        },
        onTrackChange: (index) => setTrackIndex(index),
        onTime: (time, total) => {
          setClock(time);
          setDuration(total);
        },
        onPlaying: (value) => setPlaying(value),
        onPlayerReady: () => setReady(true),
        onError: (message) => notify('error', message),
      },
    });
    engineRef.current = engine;
    (window as any).__tabfall = { engine };
    engine.setVolume(volume);
    engine.loadDemo(DEMO_TEX);
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify, showStatus]);

  React.useEffect(() => {
    settingsRef.current = settings;
    engineRef.current?.setSettings(settings);
    saveSettings(settings);
  }, [settings]);

  React.useEffect(() => {
    engineRef.current?.setBackgroundImage(settings.appearance.backgroundImage);
  }, [settings.appearance.backgroundImage]);

  React.useEffect(() => {
    const resetWindowScroll = () => {
      if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
      const scrolling = document.scrollingElement;
      if (scrolling && (scrolling.scrollTop !== 0 || scrolling.scrollLeft !== 0)) {
        scrolling.scrollTop = 0;
        scrolling.scrollLeft = 0;
      }
      const app = document.querySelector<HTMLElement>('.tf-app');
      if (app && (app.scrollTop !== 0 || app.scrollLeft !== 0)) {
        app.scrollTop = 0;
        app.scrollLeft = 0;
      }
    };
    const onFocus = () => requestAnimationFrame(resetWindowScroll);
    window.addEventListener('scroll', resetWindowScroll, { passive: true });
    window.addEventListener('focusin', onFocus);
    resetWindowScroll();
    return () => {
      window.removeEventListener('scroll', resetWindowScroll);
      window.removeEventListener('focusin', onFocus);
    };
  }, []);

  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setViewport({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fit = React.useMemo(() => {
    const aspect = settings.video.width / Math.max(1, settings.video.height);
    const maxW = Math.max(0, viewport.width - 36);
    const maxH = Math.max(0, viewport.height - 28);
    const width = Math.min(maxW, maxH * aspect);
    return { width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(width / aspect)) };
  }, [viewport, settings.video.width, settings.video.height]);

  React.useEffect(() => {
    if (fit.width > 2 && fit.height > 2) {
      engineRef.current?.resize(fit.width, fit.height, window.devicePixelRatio || 1);
    }
  }, [fit]);

  const updateLayout = React.useCallback((patch: Partial<LayoutSettings>) => {
    setSettings((previous) => ({ ...previous, layout: { ...previous.layout, ...patch } }));
  }, []);

  const updateAppearance = React.useCallback((patch: Partial<AppearanceSettings>) => {
    setSettings((previous) => ({
      ...previous,
      appearance: {
        ...previous.appearance,
        ...patch,
        preset: patch.preset ?? (Object.keys(patch).length > 0 ? 'custom' : previous.appearance.preset),
      },
    }));
  }, []);

  const updateVideo = React.useCallback((patch: Partial<VideoSettings>) => {
    setSettings((previous) => ({ ...previous, video: { ...previous.video, ...patch } }));
  }, []);

  const applyPreset = React.useCallback((id: string) => {
    const preset = APPEARANCE_PRESETS.find((entry) => entry.id === id);
    if (!preset) return;
    setSettings((previous) => ({
      ...previous,
      appearance: { ...previous.appearance, ...preset.patch, preset: id },
    }));
  }, []);

  const resetLayout = React.useCallback(() => {
    setSettings((previous) => ({ ...previous, layout: { ...DEFAULT_LAYOUT } }));
    notify('info', '布局已恢复默认');
  }, [notify]);

  const resetAppearance = React.useCallback(() => {
    setSettings((previous) => ({
      ...previous,
      appearance: { ...JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)), backgroundImage: previous.appearance.backgroundImage },
    }));
    notify('info', '外观已重置');
  }, [notify]);

  const openFilePicker = React.useCallback(() => fileInputRef.current?.click(), []);

  const toggleScoreCard = React.useCallback(() => {
    setScoreCardCollapsed((previous) => {
      const next = !previous;
      saveScoreCardCollapsed(next);
      return next;
    });
  }, []);

  const toggleSidebar = React.useCallback(() => {
    setSidebarCollapsed((previous) => {
      const next = !previous;
      saveSidebarCollapsed(next);
      return next;
    });
  }, []);

  const resetExportBeforeScoreChange = React.useCallback((): boolean => {
    if (exportState.status === 'running') {
      notify('info', '正在导出，完成或取消后再换谱');
      return false;
    }
    setExportState((previous) => {
      if (previous.url) URL.revokeObjectURL(previous.url);
      return IDLE_EXPORT;
    });
    return true;
  }, [exportState.status, notify]);

  const loadFile = React.useCallback((file: File) => {
    if (!resetExportBeforeScoreChange()) return;
    setFileName(file.name);
    engineRef.current?.loadFile(file);
  }, [resetExportBeforeScoreChange]);

  const loadDemoScore = React.useCallback(() => {
    if (!resetExportBeforeScoreChange()) return;
    engineRef.current?.loadDemo(DEMO_TEX);
  }, [resetExportBeforeScoreChange]);

  const onFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) loadFile(file);
    event.target.value = '';
  };

  const onBackgroundFile = React.useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      notify('error', '请选择图片文件作为背景');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || '');
      if (value) updateAppearance({ backgroundImage: value });
    };
    reader.onerror = () => notify('error', '无法读取背景图文件');
    reader.readAsDataURL(file);
  }, [notify, updateAppearance]);

  const togglePlay = React.useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.playingNow) engine.pause();
    else engine.play();
  }, []);

  const restart = React.useCallback(() => {
    engineRef.current?.restart();
  }, []);

  const seek = React.useCallback((value: number) => {
    engineRef.current?.seek(value);
    setClock(value);
  }, []);

  const stepClock = React.useCallback((deltaMs: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    seek(clamp(engine.currentClock + deltaMs, 0, duration));
  }, [duration, seek]);

  const changeTrack = React.useCallback((index: number) => {
    engineRef.current?.setTrack(index);
    setTrackIndex(index);
  }, []);

  const changeVolume = React.useCallback((value: number) => {
    setVolume(value);
    const isZero = value <= 0.001;
    setMuted(isZero);
    engineRef.current?.setVolume(value);
  }, []);

  const toggleMute = React.useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      const applied = next ? 0 : (volume > 0.01 ? volume : 0.85);
      if (!next && volume <= 0.01) setVolume(0.85);
      engineRef.current?.setVolume(applied);
      return next;
    });
  }, [volume]);

  const testHitEffect = React.useCallback(() => {
    engineRef.current?.triggerPreviewEffect();
  }, []);

  const closeExport = React.useCallback(() => {
    setExportOpen(false);
    if (exportState.status !== 'running') {
      window.setTimeout(() => {
        setExportState((previous) => {
          if (previous.url) URL.revokeObjectURL(previous.url);
          return IDLE_EXPORT;
        });
      }, 120);
    }
  }, [exportState.status]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (exportOpen) {
        if (event.key === 'Escape' && exportState.status !== 'running') {
          event.preventDefault();
          closeExport();
        }
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (event.code === 'Space') {
        if (tag === 'button') return;
        event.preventDefault();
        togglePlay();
      } else if (event.code === 'Home') {
        event.preventDefault();
        seek(0);
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        stepClock(-1000);
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        stepClock(1000);
      } else if (event.key === 'e' || event.key === 'E') {
        if (loaded && !event.metaKey && !event.ctrlKey && !event.altKey) setExportOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeExport, exportOpen, exportState.status, loaded, seek, stepClock, togglePlay]);

  React.useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const startExport = React.useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !loaded) return;
    cancelRef.current = false;
    setExportState({ ...IDLE_EXPORT, status: 'running', phase: 'audio', progress: 0 });
    engine.setSettings(settingsRef.current);
    try {
      const result = await engine.exportCurrent({
        width: settingsRef.current.video.width,
        height: settingsRef.current.video.height,
        fps: settingsRef.current.video.fps,
        container: settingsRef.current.video.container,
        quality: settingsRef.current.video.quality,
        includeAudio: settingsRef.current.video.includeAudio,
        onProgress: (progress, phase) => {
          setExportState((previous) => ({ ...previous, progress, phase }));
        },
        isCancelled: () => cancelRef.current,
      });
      const extension = settingsRef.current.video.container === 'mp4'
        ? 'mp4'
        : settingsRef.current.video.container === 'png-tar'
          ? 'tar'
          : 'webm';
      const base = sanitizeName(settingsRef.current.video.filename)
        || sanitizeName(`${loaded.meta.title || 'tabfall'}${loaded.meta.artist ? ` - ${loaded.meta.artist}` : ''}`)
        || 'tabfall';
      const name = `${base.replace(new RegExp(`\\.${extension}$`, 'i'), '')}.${extension}`;
      const url = URL.createObjectURL(result.blob);
      setExportState({
        status: 'done', progress: 100, phase: 'finalize', error: '', warning: result.warning ?? '',
        url, name, size: result.blob.size,
      });
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      notify('success', '视频已导出');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (cancelRef.current || message === 'cancelled') {
        setExportState({ ...IDLE_EXPORT, status: 'error', error: '已取消导出' });
      } else {
        setExportState((previous) => ({ ...previous, status: 'error', progress: 0, error: message }));
      }
    }
  }, [loaded, notify]);

  const downloadCueSheet = React.useCallback(() => {
    const engine = engineRef.current;
    if (!engine || !loaded) return;
    try {
      const cue = engine.buildCurrentCueSheet();
      const base = sanitizeName(settingsRef.current.video.filename)
        || sanitizeName(`${loaded.meta.title || 'tabfall'}${loaded.meta.artist ? ` - ${loaded.meta.artist}` : ''}`)
        || 'tabfall';
      const blob = new Blob([JSON.stringify(cue, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${base}.cuesheet.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('success', '时间轴 JSON 已导出（可直接驱动 Baku / Blender）');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : String(error));
    }
  }, [loaded, notify]);

  const configLabel = React.useCallback((): string => {
    const app = settingsRef.current.appearance;
    const presetLabel = APPEARANCE_PRESETS.find((p) => p.id === app.preset)?.label;
    const scoreTitle = loaded?.meta.title?.trim();
    return scoreTitle
      ? `${scoreTitle} (${presetLabel ?? app.preset})`
      : (presetLabel ?? app.preset ?? 'tabfall-style');
  }, [loaded]);

  const downloadConfig = React.useCallback(() => {
    try {
      const label = configLabel();
      const json = serializeTabfallConfig(settingsRef.current, { name: label });
      const base = sanitizeName(settingsRef.current.video.filename)
        || sanitizeName(loaded?.meta.title || '')
        || sanitizeName(settingsRef.current.appearance.preset || 'tabfall')
        || 'tabfall';
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${base}.tabfall.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('success', '配置已导出（.tabfall.json）');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : String(error));
    }
  }, [configLabel, loaded, notify]);

  const copyConfigJson = React.useCallback(async () => {
    try {
      const json = serializeTabfallConfig(settingsRef.current, { name: configLabel() });
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
      } else {
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      notify('success', '配置 JSON 已复制到剪贴板，可直接发给 AI Agent');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : '复制失败，请使用导出配置');
    }
  }, [configLabel, notify]);

  const openConfigPicker = React.useCallback(() => {
    configInputRef.current?.click();
  }, []);

  const importConfigFile = React.useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const { settings: imported, name, warnings } = parseTabfallConfig(text);
      setSettings(imported);
      const suffix = warnings.length > 0 ? `（${warnings[0]}）` : '';
      notify('success', `已导入配置${name ? `：${name}` : ''}${suffix}`);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : '导入配置失败');
    }
  }, [notify]);

  const onConfigInput = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void importConfigFile(file);
  }, [importConfigFile]);

  const downloadResult = React.useCallback(() => {
    if (!exportState.url) return;
    const anchor = document.createElement('a');
    anchor.href = exportState.url;
    anchor.download = exportState.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [exportState]);

  const totalDuration = loaded?.meta.durationMs ?? 0;
  const progress = totalDuration > 0 ? clamp(clock / totalDuration, 0, 1) : 0;
  const phaseLabel = clock < 0 ? '预备' : status.kind === 'ready' ? (playing ? '播放中' : '已就绪') : status.kind === 'loading' ? '解析中' : '待机';
  const audioLabel = loaded ? (loaded.meta.hasBackingTrack ? '内置伴奏' : 'alphaTab 合成') : '—';
  const currentTrack = loaded?.tracks.find((entry) => entry.info.index === trackIndex);
  const notes = currentTrack?.notes.length ?? 0;
  const density = React.useMemo(
    () => buildNoteDensity(currentTrack?.notes ?? [], totalDuration, 88),
    [currentTrack, totalDuration],
  );
  const firstNoteMs = currentTrack?.notes[0]?.timeMs ?? 0;

  return (
    <div
      className="tf-app"
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => { event.preventDefault(); }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        const file = event.dataTransfer.files?.[0];
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.json') || file.type === 'application/json') {
          void importConfigFile(file);
        } else {
          loadFile(file);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.gp8,.musicxml,.mxl,.xml,.tex,.alphatex"
        hidden
        onChange={onFileInput}
      />
      <input
        ref={configInputRef}
        type="file"
        accept=".json,.tabfall.json,application/json"
        hidden
        onChange={onConfigInput}
      />
      <div ref={hostRef} aria-hidden="true" />

      <header className="tf-topbar">
        <div className="tf-brand">
          <span className="tf-brand-mark" aria-hidden="true">
            <i /><i /><i />
            <b />
          </span>
          <div>
            <strong>TABFALL</strong>
            <small>音游谱面视频工坊</small>
          </div>
        </div>

        <div className="tf-topbar-file">
          <span className={`tf-dot ${status.kind}`} />
          <span className="tf-topbar-filename" title={fileName}>{fileName || '未载入曲谱'}</span>
          {loaded && <em>{formatResolution(settings.video.width, settings.video.height)} · {settings.video.fps}fps</em>}
        </div>

        <div className="tf-topbar-quick" aria-label="画幅、方向与叠加快捷切换">
          <div className="tf-quick-group" title="切换竖版下落 / 横版传统吉他谱方向">
            <button
              type="button"
              className={settings.layout.orientation === 'vertical' ? 'is-active' : ''}
              onClick={() => updateLayout({ orientation: 'vertical' })}
            >
              竖版
            </button>
            <button
              type="button"
              className={settings.layout.orientation === 'horizontal' ? 'is-active' : ''}
              onClick={() => updateLayout({ orientation: 'horizontal' })}
            >
              横版
            </button>
          </div>
          <div className="tf-quick-group">
            {QUICK_ASPECTS.map((aspect) => {
              const active = settings.video.width === aspect.width && settings.video.height === aspect.height;
              return (
                <button
                  key={aspect.label}
                  type="button"
                  className={active ? 'is-active' : ''}
                  onClick={() => updateVideo({ width: aspect.width, height: aspect.height })}
                  title={`切换预览与导出画幅为 ${aspect.width}×${aspect.height}`}
                >
                  {aspect.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={`tf-quick-pill ${settings.appearance.backgroundMode === 'black' ? 'is-active' : ''}`}
            onClick={() => updateAppearance({
              backgroundMode: settings.appearance.backgroundMode === 'black' ? 'gradient' : 'black',
            })}
            title="一键切换纯黑叠加模式（#000 底 + 边缘淡出）"
          >
            纯黑叠加
          </button>
        </div>

        <div className="tf-topbar-actions">
          <button type="button" className="tf-btn is-ghost" onClick={openFilePicker}>{Icons.upload} 打开曲谱</button>
          <button type="button" className="tf-btn is-ghost" onClick={loadDemoScore}>示例</button>
          <button type="button" className="tf-btn is-primary" onClick={() => setExportOpen(true)} disabled={!loaded}>
            {Icons.download} 导出视频
          </button>
        </div>
      </header>

      <main className={`tf-main ${sidebarCollapsed ? 'is-theater' : ''}`}>
        <section className="tf-stage">
          <div className="tf-stage-top">
            <div className="tf-stage-chips">
              <span className={`tf-chip ${phaseLabel === '播放中' ? 'is-live' : phaseLabel === '预备' ? 'is-ready' : ''}`}>
                <i className="tf-chip-dot" aria-hidden="true" />
                {phaseLabel}
              </span>
              <span className="tf-chip">{audioLabel}</span>
              <span className="tf-chip">{ready ? '音色就绪' : '音色按需加载'}</span>
              {settings.layout.perspectiveAxis !== 'off' && (
                <span className="tf-chip is-accent">
                  透视 {settings.layout.perspectiveAxis === 'vertical' ? '纵向' : '横向'} {settings.layout.perspectiveAngle}°
                </span>
              )}
              {firstNoteMs > 3000 && (
                <button
                  type="button"
                  className="tf-chip is-action"
                  onClick={() => seek(Math.max(0, firstNoteMs - 1200))}
                >
                  跳到首音 {formatClock(firstNoteMs)}
                </button>
              )}
            </div>
            <div className="tf-stage-meta">
              {loaded && <span>{Math.round(loaded.meta.tempo)} BPM</span>}
              {currentTrack && <span>{currentTrack.info.stringCount} 弦 · {notes.toLocaleString()} 音</span>}
              <button
                type="button"
                className={`tf-icon-btn is-compact ${sidebarCollapsed ? 'is-active' : ''}`}
                onClick={toggleSidebar}
                aria-label={sidebarCollapsed ? '展开参数栏' : '收起参数栏'}
                title={sidebarCollapsed ? '展开右侧参数栏' : '收起右侧参数栏（剧场模式）'}
              >
                {Icons.panelRight}
              </button>
            </div>
          </div>

          <div className="tf-stage-body" ref={stageRef}>
            <div
              className={`tf-preview-shell ${dragging ? 'is-dragging' : ''} ${settings.appearance.backgroundMode === 'transparent' ? 'is-transparent' : ''}`}
              style={{ width: fit.width, height: fit.height }}
            >
              <canvas
                ref={canvasRef}
                className="tf-canvas"
                style={{ width: fit.width, height: fit.height }}
                aria-label="音游风格六线谱预览"
              />
              <StageOverlay status={status} loaded={loaded} ready={ready} onOpen={openFilePicker} />
              {dragging && <div className="tf-drop-hint">{Icons.uploadCloud}<strong>松开以载入曲谱或配置</strong><small>GP3–GP8 / MusicXML / AlphaTex / .tabfall.json</small></div>}
            </div>
          </div>

          <div className="tf-transport">
            <div className="tf-transport-controls">
              <button type="button" className="tf-play" onClick={togglePlay} disabled={!loaded} aria-label={playing ? '暂停' : '播放'}>
                {playing ? Icons.pause : Icons.play}
              </button>
              <button type="button" className="tf-icon-btn" onClick={restart} disabled={!loaded} aria-label="从头开始" title="从头开始 (Home)">{Icons.restart}</button>
              <button type="button" className="tf-icon-btn is-step" onClick={() => stepClock(-1000)} disabled={!loaded} aria-label="后退 1 秒" title="后退 1 秒 (←)">{Icons.stepBack}</button>
              <button type="button" className="tf-icon-btn is-step" onClick={() => stepClock(1000)} disabled={!loaded} aria-label="前进 1 秒" title="前进 1 秒 (→)">{Icons.stepForward}</button>
            </div>

            <div className="tf-time">
              <strong>{formatClock(clock)}</strong>
              <span>/ {formatClock(totalDuration)}</span>
            </div>

            <div className="tf-seek">
              {density.length > 0 && (
                <div className="tf-density" aria-hidden="true">
                  {density.map((level, index) => (
                    <i
                      key={index}
                      className={index / density.length <= progress ? 'is-past' : ''}
                      style={{ height: `${Math.max(12, Math.round(level * 100))}%` }}
                    />
                  ))}
                </div>
              )}
              <input
                type="range"
                min={0}
                max={Math.max(1, totalDuration)}
                step={10}
                value={clamp(clock, 0, totalDuration)}
                disabled={!loaded}
                onChange={(event) => seek(Number(event.target.value))}
                style={{ '--fill': `${progress * 100}%` } as React.CSSProperties}
                aria-label="播放进度"
              />
            </div>

            <div className="tf-volume">
              <button
                type="button"
                className="tf-mute-btn"
                onClick={toggleMute}
                aria-label={muted ? '取消静音' : '静音'}
                title={muted ? '取消静音' : '静音'}
              >
                {muted ? Icons.volumeMuted : Icons.volume}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(event) => changeVolume(Number(event.target.value))}
                style={{ '--fill': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                aria-label="音量"
              />
            </div>

            <div className="tf-transport-hint" title="Space 播放/暂停 · ←/→ 跳转 1 秒 · Home 回到开头 · E 导出">
              <kbd>Space</kbd> <kbd>←</kbd><kbd>→</kbd> <kbd>E</kbd>
            </div>
          </div>
        </section>

        <aside className={`tf-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`} aria-hidden={sidebarCollapsed}>
          <ScoreCard
            loaded={loaded}
            trackIndex={trackIndex}
            fileName={fileName}
            collapsed={scoreCardCollapsed}
            onToggleCollapsed={toggleScoreCard}
            onTrack={changeTrack}
            onSeek={seek}
            status={status}
          />
          <nav className="tf-tabs" aria-label="设置分类">
            {TABS.map((item) => (
              <button
                type="button"
                key={item.id}
                className={tab === item.id ? 'is-active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="tf-sidebar-scroll">
            {tab === 'layout' && (
              <LayoutPanel
                settings={settings}
                loaded={loaded}
                trackIndex={trackIndex}
                durationMs={totalDuration}
                onLayout={updateLayout}
                onReset={resetLayout}
              />
            )}
            {tab === 'look' && (
              <LookPanel
                settings={settings}
                loaded={loaded}
                trackIndex={trackIndex}
                durationMs={totalDuration}
                onAppearance={updateAppearance}
                onPreset={applyPreset}
                onReset={resetAppearance}
                onBackgroundFile={onBackgroundFile}
                onClearBackground={() => updateAppearance({ backgroundImage: null })}
              />
            )}
            {tab === 'effects' && (
              <EffectsPanel
                settings={settings}
                onAppearance={updateAppearance}
                onTestEffect={testHitEffect}
                canTestEffect={!!loaded}
              />
            )}
            {tab === 'video' && (
              <VideoPanel
                settings={settings}
                loaded={loaded}
                trackIndex={trackIndex}
                durationMs={totalDuration}
                onVideo={updateVideo}
                onExport={() => setExportOpen(true)}
                onExportCueSheet={downloadCueSheet}
                onExportConfig={downloadConfig}
                onImportConfig={openConfigPicker}
                onCopyConfig={() => { void copyConfigJson(); }}
                exporting={exportState.status === 'running'}
              />
            )}
          </div>
          <footer className="tf-sidebar-foot">
            <span>解析 / 音源 <b>alphaTab</b></span>
            <span className="tf-credit">本地离线处理 · 不上传</span>
          </footer>
        </aside>
      </main>

      <ExportDialog
        open={exportOpen}
        settings={settings}
        loaded={loaded}
        durationMs={totalDuration}
        state={exportState}
        onClose={closeExport}
        onVideo={updateVideo}
        onStart={startExport}
        onCancel={() => { cancelRef.current = true; }}
        onDownload={downloadResult}
      />
      {toast && <div className={`tf-toast is-${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
