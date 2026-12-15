import * as React from 'react';
import { estimateExportDurationMs } from '../core/export-video';
import {
  APPEARANCE_PRESETS,
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  RESOLUTIONS,
  type AppearanceSettings,
  type BackgroundMode,
  type ExportContainer,
  type LayoutSettings,
  type LoadedScore,
  type ProjectSettings,
  type RenderEngine,
  type VideoSettings,
} from '../core/types';
import {
  CollapsibleGroup,
  ColorField,
  Field,
  Icons,
  NumberInput,
  Segmented,
  Select,
  Slider,
  TextInput,
  Toggle,
} from './ui/controls';
import { estimateExportBytes, formatBytes, formatClock, formatResolution, resolutionId } from './storage';

interface CommonProps {
  settings: ProjectSettings;
  loaded: LoadedScore | null;
  trackIndex: number;
  durationMs: number;
}

function resolvedTotalMs(loaded: LoadedScore | null, durationMs: number, layout: LayoutSettings): number {
  const leadInMs = layout.leadInSec * 1000;
  const outroMs = layout.outroSec * 1000;
  return loaded
    ? estimateExportDurationMs(loaded, leadInMs, outroMs)
    : durationMs + leadInMs + outroMs;
}

interface LayoutPanelProps extends CommonProps {
  onLayout: (patch: Partial<LayoutSettings>) => void;
  onReset: () => void;
}

export const LayoutPanel = React.memo(function LayoutPanel(props: LayoutPanelProps): React.ReactElement {
  const { layout } = props.settings;
  const horizontal = layout.orientation === 'horizontal';
  const totalMs = resolvedTotalMs(props.loaded, props.durationMs, layout);
  return (
    <div className="tf-panel">
      <CollapsibleGroup
        title="方向与滚动"
        badge={`${horizontal ? '横版' : '竖版'} · ${layout.spacing === 'beat' ? `${layout.pxPerBeat} px/拍` : `${layout.pxPerSecond} px/s`}`}
        action={
          <button type="button" className="tf-text-btn" onClick={props.onReset}>{Icons.reset} 恢复默认</button>
        }
      >
        <Segmented
          label="谱面方向"
          value={layout.orientation}
          options={[
            { value: 'vertical', label: '竖版下落', title: '六根弦竖排，音符自上而下下落' },
            { value: 'horizontal', label: '横版传统', title: '与传统吉他谱一致：六根弦横排，音符从右向左滚动' },
          ]}
          onChange={(value) => props.onLayout({ orientation: value })}
          hint={horizontal
            ? '传统吉他六线谱方向（高音弦在上，音符从右向左过线），保留全部音游动效。'
            : '竖排下落式音游方向，音符自上而下落入底部判定线。'}
        />
        <Segmented
          label="间距基准"
          value={layout.spacing}
          options={[
            { value: 'beat', label: '按拍子', title: '每拍固定长度，4 分音符 = 4 个 16 分音符' },
            { value: 'time', label: '按时间', title: '每秒钟固定长度，速度随曲速变化' },
          ]}
          onChange={(value) => props.onLayout({ spacing: value })}
          hint={layout.spacing === 'beat'
            ? '拍子基准：音符间距严格等于书写时值，曲速变化时滚动速度随之变化。'
            : '时间基准：每秒移动距离相同，慢速段落会显得更疏。'}
        />
        {layout.spacing === 'beat' ? (
          <Slider
            label="每拍长度"
            value={layout.pxPerBeat}
            defaultValue={DEFAULT_LAYOUT.pxPerBeat}
            min={50}
            max={720}
            step={5}
            unit="px"
            display={(value) => `${value} px/拍`}
            onChange={(value) => props.onLayout({ pxPerBeat: value })}
            hint="1080p 画布基准；16 分音符是它的 1/4（滑块双击恢复默认）。"
          />
        ) : (
          <Slider
            label="下落速度"
            value={layout.pxPerSecond}
            defaultValue={DEFAULT_LAYOUT.pxPerSecond}
            min={80}
            max={2400}
            step={10}
            unit="px/s"
            display={(value) => `${value} px/秒`}
            onChange={(value) => props.onLayout({ pxPerSecond: value })}
          />
        )}
        <div className="tf-grid-2">
          <Slider
            label="平滑强度"
            value={layout.smoothing}
            defaultValue={DEFAULT_LAYOUT.smoothing}
            min={0}
            max={1}
            step={0.05}
            display={(value) => `${Math.round(value * 100)}%`}
            onChange={(value) => props.onLayout({ smoothing: value })}
          />
          <Select
            label="预读补偿"
            value={layout.lookahead}
            options={[
              { value: 'off', label: '关闭' },
              { value: 'conservative', label: '保守' },
              { value: 'normal', label: '标准' },
              { value: 'aggressive', label: '激进' },
            ]}
            onChange={(value) => props.onLayout({ lookahead: value as LayoutSettings['lookahead'] })}
          />
        </div>
        <p className="tf-hint">只平滑画面滚动位置，不影响音频、判定与击中时刻。</p>
      </CollapsibleGroup>

      <CollapsibleGroup
        title="取景与透视"
        badge={layout.perspectiveAxis === 'off' ? '平面' : `${layout.perspectiveAxis === 'vertical' ? '纵向' : '横向'} ${layout.perspectiveAngle}°`}
      >
        <div className="tf-grid-2">
          <Slider
            label={horizontal ? '预视区间' : '判定线高度'}
            value={layout.hitLineRatio}
            defaultValue={DEFAULT_LAYOUT.hitLineRatio}
            min={0.55}
            max={0.94}
            step={0.01}
            display={(value) => `${Math.round(value * 100)}%`}
            onChange={(value) => props.onLayout({ hitLineRatio: value })}
          />
          <Slider
            label="音符大小"
            value={layout.noteScale}
            defaultValue={DEFAULT_LAYOUT.noteScale}
            min={0.65}
            max={1.45}
            step={0.05}
            display={(value) => `${Math.round(value * 100)}%`}
            onChange={(value) => props.onLayout({ noteScale: value })}
          />
          <Slider
            label={horizontal ? '弦距高度' : '轨道宽度'}
            value={layout.laneWidth}
            defaultValue={DEFAULT_LAYOUT.laneWidth}
            min={0.55}
            max={1.6}
            step={0.05}
            display={(value) => `${Math.round(value * 100)}%`}
            onChange={(value) => props.onLayout({ laneWidth: value })}
          />
          <Slider
            label={horizontal ? '垂直位置' : '水平位置'}
            value={layout.laneOffset}
            defaultValue={DEFAULT_LAYOUT.laneOffset}
            min={-0.25}
            max={0.25}
            step={0.01}
            display={(value) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}%`}
            onChange={(value) => props.onLayout({ laneOffset: value })}
          />
        </div>
        <Segmented
          label="透视视角"
          value={layout.perspectiveAxis}
          options={[
            { value: 'off', label: '关闭' },
            { value: 'vertical', label: '纵向' },
            { value: 'horizontal', label: '横向' },
          ]}
          onChange={(value) => props.onLayout({ perspectiveAxis: value as LayoutSettings['perspectiveAxis'] })}
          hint={layout.perspectiveAxis === 'off'
            ? '纵向让轨道上下产生纵深，横向让左右产生纵深；标题和进度条保持平面。'
            : '以近端为 1× 收窄远端，不放大、不裁切；负角度翻转近远端。'}
        />
        {layout.perspectiveAxis !== 'off' && (
          <Slider
            label="透视角度"
            value={layout.perspectiveAngle}
            defaultValue={DEFAULT_LAYOUT.perspectiveAngle}
            min={-60}
            max={60}
            step={1}
            unit="°"
            display={(value) => `${value > 0 ? '+' : ''}${value}°`}
            onChange={(value) => props.onLayout({ perspectiveAngle: value })}
          />
        )}
      </CollapsibleGroup>

      <CollapsibleGroup title="时间轴" badge={formatClock(totalMs)}>
        <div className="tf-grid-2">
          <Slider
            label="预备时间"
            value={layout.leadInSec}
            defaultValue={DEFAULT_LAYOUT.leadInSec}
            min={0}
            max={6}
            step={0.5}
            unit="s"
            display={(value) => `${value.toFixed(1)} s`}
            onChange={(value) => props.onLayout({ leadInSec: value })}
          />
          <Slider
            label="尾奏留白"
            value={layout.outroSec}
            defaultValue={DEFAULT_LAYOUT.outroSec}
            min={0}
            max={6}
            step={0.5}
            unit="s"
            display={(value) => `${value.toFixed(1)} s`}
            onChange={(value) => props.onLayout({ outroSec: value })}
          />
        </div>
        <div className="tf-info-line">
          <span>预计成片时长</span>
          <strong>{formatClock(totalMs)}</strong>
        </div>
      </CollapsibleGroup>
    </div>
  );
});

interface LookPanelProps extends CommonProps {
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
  onPreset: (id: string) => void;
  onReset: () => void;
  onBackgroundFile: (file: File) => void;
  onClearBackground: () => void;
}

const VOICE_LABELS = ['高音声部 (V1)', '低音声部 (V2)', '声部 3 (V3)', '声部 4 (V4)'] as const;
const KEY_LABELS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const LookPanel = React.memo(function LookPanel(props: LookPanelProps): React.ReactElement {
  const { appearance, layout } = props.settings;
  const horizontal = layout.orientation === 'horizontal';
  const imageInput = React.useRef<HTMLInputElement | null>(null);
  const set = (patch: Partial<AppearanceSettings>) => props.onAppearance(patch);
  const linkSummary = [
    appearance.connectLegato ? '连音' : '',
    appearance.connectSlide ? '滑音' : '',
    appearance.showBendEffects ? '推弦' : '',
    appearance.tailMode === 'off' ? '无尾迹' : appearance.tailMode === 'long' ? '长音尾迹' : '全尾迹',
  ].filter(Boolean).join(' · ');

  return (
    <div className="tf-panel">
      <CollapsibleGroup
        title="视觉预设"
        action={
          <button type="button" className="tf-text-btn" onClick={props.onReset}>{Icons.reset} 重置外观</button>
        }
      >
        <div className="tf-preset-grid">
          {APPEARANCE_PRESETS.map((preset) => {
            const top = preset.patch.backgroundMode === 'black' ? '#000000' : (preset.patch.backgroundTop ?? appearance.backgroundTop);
            const bottom = preset.patch.backgroundMode === 'black' ? '#000000' : (preset.patch.backgroundBottom ?? appearance.backgroundBottom);
            const accent = preset.patch.accent ?? appearance.accent;
            const accent2 = preset.patch.accent2 ?? appearance.accent2;
            return (
              <button
                type="button"
                key={preset.id}
                className={`tf-preset-card ${appearance.preset === preset.id ? 'is-active' : ''}`}
                onClick={() => props.onPreset(preset.id)}
              >
                <span
                  className="tf-preset-swatch"
                  style={{ background: `linear-gradient(150deg, ${top}, ${bottom})` }}
                  aria-hidden="true"
                >
                  <i style={{ background: accent }} />
                  <i style={{ background: accent2 }} />
                </span>
                <span className="tf-preset-name">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </CollapsibleGroup>

      <CollapsibleGroup
        title="画布与轨道"
        badge={
          `${appearance.renderEngine === 'webgl' ? 'WebGL2 3D' : 'Canvas 2D'} · ${
            appearance.backgroundMode === 'transparent'
              ? '透明通道'
              : appearance.backgroundMode === 'black'
                ? '纯黑叠加'
                : '渐变底'
          }`
        }
      >
        <Segmented
          label="渲染引擎"
          value={appearance.renderEngine}
          options={[
            { value: 'canvas2d', label: 'Canvas 2D（经典）' },
            { value: 'webgl', label: 'WebGL2 电影光影' },
          ]}
          onChange={(value) => set({ renderEngine: value as RenderEngine })}
          hint={appearance.renderEngine === 'webgl'
            ? 'Three.js 实时 HDR Bloom 辉光 + 3D 立体音符与物理震弦，支持透明通道导出。'
            : '经典矢量 2D 引擎，完整保留 Phigros 等纯平面特效与高锐度排版。'}
        />
        {appearance.renderEngine === 'webgl' && (
          <div className="tf-grid-2">
            <Slider
              label="HDR 辉光"
              value={appearance.webglBloom}
              defaultValue={DEFAULT_APPEARANCE.webglBloom}
              min={0}
              max={2}
              step={0.05}
              display={(v) => `${Math.round(v * 100)}%`}
              onChange={(value) => set({ webglBloom: value })}
            />
            <Slider
              label="3D 电影倾角"
              value={appearance.webglCameraTilt}
              defaultValue={DEFAULT_APPEARANCE.webglCameraTilt}
              min={0}
              max={1}
              step={0.02}
              display={(v) => (v <= 0.02 ? '平面并列' : `${Math.round(v * 100)}%`)}
              onChange={(value) => set({ webglCameraTilt: value })}
            />
            <Slider
              label="光学色散"
              value={appearance.webglChromatic}
              defaultValue={DEFAULT_APPEARANCE.webglChromatic}
              min={0}
              max={1}
              step={0.02}
              display={(v) => `${Math.round(v * 100)}%`}
              onChange={(value) => set({ webglChromatic: value })}
            />
            {appearance.backgroundMode === 'gradient' && (
              <Slider
                label="虚空流体浓度"
                value={appearance.webglFluid}
                defaultValue={DEFAULT_APPEARANCE.webglFluid}
                min={0}
                max={1.5}
                step={0.05}
                display={(v) => (v <= 0.02 ? '关闭' : `${Math.round(v * 100)}%`)}
                onChange={(value) => set({ webglFluid: value })}
              />
            )}
          </div>
        )}
        <Segmented
          label="背景模式"
          value={appearance.backgroundMode}
          options={[
            { value: 'gradient', label: '渐变' },
            { value: 'black', label: '纯黑' },
            { value: 'transparent', label: '透明通道' },
          ]}
          onChange={(value) => set({ backgroundMode: value as BackgroundMode })}
          hint={appearance.backgroundMode === 'transparent'
            ? '真 RGBA 透明背景，搭配「PNG 序列」导出可直接拖入达芬奇 / PR / AE 与实拍画面并列合成。'
            : appearance.backgroundMode === 'black'
              ? '真正 #000 纯黑底，四边淡到 0，可直接用加亮/滤色叠到其他视频。'
              : undefined}
        />
        <div className="tf-grid-2">
          {appearance.backgroundMode === 'gradient' && (
            <>
              <ColorField label="背景上" value={appearance.backgroundTop} onChange={(value) => set({ backgroundTop: value })} />
              <ColorField label="背景下" value={appearance.backgroundBottom} onChange={(value) => set({ backgroundBottom: value })} />
            </>
          )}
          <ColorField label="主强调色" value={appearance.accent} onChange={(value) => set({ accent: value })} />
          <ColorField label="副强调色" value={appearance.accent2} onChange={(value) => set({ accent2: value })} />
        </div>
        {appearance.backgroundMode === 'gradient' && (
          <div className="tf-inline-actions">
            <input
              ref={imageInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) props.onBackgroundFile(file);
                event.target.value = '';
              }}
            />
            <button type="button" className="tf-btn is-ghost is-small" onClick={() => imageInput.current?.click()}>
              {Icons.upload} {appearance.backgroundImage ? '更换背景图' : '上传背景图'}
            </button>
            {appearance.backgroundImage && (
              <button type="button" className="tf-btn is-ghost is-small" onClick={props.onClearBackground}>移除背景图</button>
            )}
          </div>
        )}
        {appearance.backgroundMode === 'gradient' && appearance.backgroundImage && (
          <div className="tf-grid-2">
            <Slider label="背景压暗" value={appearance.backgroundImageDim} defaultValue={DEFAULT_APPEARANCE.backgroundImageDim} min={0} max={0.95} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ backgroundImageDim: value })} />
            <Slider label="背景模糊" value={appearance.backgroundImageBlur} defaultValue={DEFAULT_APPEARANCE.backgroundImageBlur} min={0} max={30} step={1} unit="px" onChange={(value) => set({ backgroundImageBlur: value })} />
          </div>
        )}
        <Slider label="轨道辉光" value={appearance.laneGlow} defaultValue={DEFAULT_APPEARANCE.laneGlow} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ laneGlow: value })} />
      </CollapsibleGroup>

      <CollapsibleGroup
        title="音符样式"
        badge={appearance.noteShape}
      >
        <Segmented
          label="外形"
          value={appearance.noteShape}
          options={[
            { value: 'capsule', label: '胶囊' },
            { value: 'circle', label: '圆形' },
            { value: 'square', label: '方形' },
            { value: 'diamond', label: '菱形' },
            { value: 'text', label: '纯数字' },
          ]}
          onChange={(value) => set({ noteShape: value })}
        />
        <Segmented
          label="音符配色"
          value={appearance.noteColorMode}
          options={[
            { value: 'uniform', label: '不区分颜色', title: '所有音符统一使用主强调色' },
            { value: 'voice', label: '按声部区分', title: '读取 GP 文件 Voicing：高音声部与低音声部不同色' },
            { value: 'key', label: '按调性区分', title: '读取 GP 文件调号：歌曲变调后音符颜色随之改变' },
          ]}
          onChange={(value) => set({ noteColorMode: value })}
          hint={appearance.noteColorMode === 'uniform'
            ? '所有音符使用统一主强调色。'
            : appearance.noteColorMode === 'voice'
              ? '依据 GP 谱面多声部（Voicing）上色：高音旋律声部与低音伴奏声部呈现不同色彩。'
              : '依据 GP 小节调号（Key Signature）上色：歌曲发生变调时音符颜色自动切换，小调微调色相。'}
        />
        {appearance.noteColorMode === 'uniform' && (
          <ColorField label="统一音符颜色" value={appearance.accent} onChange={(value) => set({ accent: value })} />
        )}
        {appearance.noteColorMode === 'voice' && (
          <Field label="声部配色（GP Voicing）">
            <div className="tf-voice-grid">
              {appearance.voiceColors.slice(0, 4).map((color, index) => (
                <label key={index} className="tf-voice-chip" title={VOICE_LABELS[index]}>
                  <span className="tf-voice-dot" style={{ background: color }} />
                  <span className="tf-voice-name">{VOICE_LABELS[index]}</span>
                  <input
                    type="color"
                    value={color}
                    onChange={(event) => {
                      const next = [...appearance.voiceColors];
                      next[index] = event.target.value;
                      set({ voiceColors: next });
                    }}
                  />
                </label>
              ))}
            </div>
          </Field>
        )}
        {appearance.noteColorMode === 'key' && (
          <Field label="12 调性色盘（点击色块可自定义）">
            <div className="tf-key-grid">
              {appearance.keyColors.slice(0, 12).map((color, index) => (
                <label key={index} className="tf-key-chip" title={`${KEY_LABELS[index]} 调`}>
                  <span style={{ background: color }} />
                  <b>{KEY_LABELS[index]}</b>
                  <input
                    type="color"
                    value={color}
                    onChange={(event) => {
                      const next = [...appearance.keyColors];
                      next[index] = event.target.value;
                      set({ keyColors: next });
                    }}
                  />
                </label>
              ))}
            </div>
          </Field>
        )}
        <div className="tf-grid-2">
          <Slider label="宽度" value={appearance.noteWidth} defaultValue={DEFAULT_APPEARANCE.noteWidth} min={0.7} max={1.4} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ noteWidth: value })} />
          <Slider label="高度" value={appearance.noteHeight} defaultValue={DEFAULT_APPEARANCE.noteHeight} min={0.7} max={1.4} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ noteHeight: value })} />
          <Slider label="圆角" value={appearance.noteRadius} defaultValue={DEFAULT_APPEARANCE.noteRadius} min={0} max={0.5} step={0.01} display={(v) => `${Math.round(v * 200)}%`} onChange={(value) => set({ noteRadius: value })} />
          <Slider label="辉光" value={appearance.noteGlow} defaultValue={DEFAULT_APPEARANCE.noteGlow} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ noteGlow: value })} />
          <Slider label="描边" value={appearance.noteBorder} defaultValue={DEFAULT_APPEARANCE.noteBorder} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ noteBorder: value })} />
        </div>
        <div className="tf-toggle-grid">
          <Toggle label="数字自动对比" checked={appearance.noteAutoText} onChange={(value) => set({ noteAutoText: value })} />
          <Toggle label="泛音菱形" checked={appearance.harmonicDiamond} onChange={(value) => set({ harmonicDiamond: value })} />
          <Toggle label="和弦横桥" checked={appearance.showChordBridges !== false} onChange={(value) => set({ showChordBridges: value })} />
          <Toggle label="技巧角标" checked={appearance.showTechniqueTags} onChange={(value) => set({ showTechniqueTags: value })} />
        </div>
        {!appearance.noteAutoText && (
          <ColorField label="数字颜色" value={appearance.noteTextColor} onChange={(value) => set({ noteTextColor: value })} />
        )}
        <TextInput
          label="数字字体"
          value={appearance.noteFont}
          onChange={(value) => set({ noteFont: value })}
          hint="CSS font-family；建议使用粗体无衬线字体。"
        />
      </CollapsibleGroup>

      <CollapsibleGroup
        title="谱线与弦位"
        badge={horizontal
          ? (appearance.stringOrder === 'high-right' ? '高音弦在上' : '高音弦在下')
          : (appearance.stringOrder === 'high-right' ? '高音弦在右' : '高音弦在左')}
        defaultOpen={false}
      >
        <div className="tf-grid-2">
          <ColorField label="谱线颜色" value={appearance.stringColor} onChange={(value) => set({ stringColor: value })} />
          <Slider label="谱线粗细" value={appearance.stringWidth} defaultValue={DEFAULT_APPEARANCE.stringWidth} min={0.5} max={4} step={0.1} unit="px" onChange={(value) => set({ stringWidth: value })} />
        </div>
        <Slider label="谱线透明度" value={appearance.stringOpacity} defaultValue={DEFAULT_APPEARANCE.stringOpacity} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ stringOpacity: value })} />
        <Segmented
          label="弦序方向"
          value={appearance.stringOrder}
          options={horizontal
            ? [
                { value: 'high-right', label: '高音弦在上', title: '标准传统吉他六线谱排布（1 弦高音 E 在最上方）' },
                { value: 'high-left', label: '高音弦在下' },
              ]
            : [
                { value: 'high-right', label: '高音弦在右', title: '顺时针旋转横向六线谱的效果' },
                { value: 'high-left', label: '高音弦在左' },
              ]}
          onChange={(value) => set({ stringOrder: value })}
        />
        <div className="tf-toggle-grid">
          <Toggle label="弦名（E2…E4）" checked={appearance.showStringLabels} onChange={(value) => set({ showStringLabels: value })} />
          <Toggle label="弦号（1…6）" checked={appearance.showStringNumbers} onChange={(value) => set({ showStringNumbers: value })} />
        </div>
      </CollapsibleGroup>

      <CollapsibleGroup title="技巧连接与尾迹" badge={linkSummary} defaultOpen={false}>
        <div className="tf-toggle-grid">
          <Toggle label="击勾弦 / 连音" checked={appearance.connectLegato} onChange={(value) => set({ connectLegato: value })} />
          <Toggle label="滑音连接" checked={appearance.connectSlide} onChange={(value) => set({ connectSlide: value })} />
        </div>
        <Toggle
          label="推弦动画与轨迹"
          checked={appearance.showBendEffects}
          onChange={(value) => set({ showBendEffects: value })}
          hint="按曲谱推弦曲线弯曲尾迹、拉伸琴弦并叠加张力光效。"
        />
        <Toggle
          label="近距离合并形状"
          checked={appearance.mergeNearShapes}
          onChange={(value) => set({ mergeNearShapes: value })}
          hint="很近的连接音合成一条连续形体；较远的保留连线。"
        />
        {appearance.mergeNearShapes && (
          <Slider
            label="合并距离"
            value={appearance.mergeDistance}
            defaultValue={DEFAULT_APPEARANCE.mergeDistance}
            min={0.8}
            max={3}
            step={0.1}
            display={(value) => `${value.toFixed(1)}× 音符高`}
            onChange={(value) => set({ mergeDistance: value })}
          />
        )}
        <Segmented
          label="远距离连线样式"
          value={appearance.connectionStyle}
          options={[
            { value: 'ribbon', label: '缎带' },
            { value: 'line', label: '细线' },
            { value: 'dashed', label: '虚线' },
          ]}
          onChange={(value) => set({ connectionStyle: value })}
        />
        <div className="tf-divider" />
        <Segmented
          label="时值尾迹"
          value={appearance.tailMode}
          options={[
            { value: 'off', label: '关闭' },
            { value: 'long', label: '长音与连音' },
            { value: 'all', label: '全部音符' },
          ]}
          onChange={(value) => set({ tailMode: value })}
          hint="尾迹长度按音符书写时值映射。"
        />
        {appearance.tailMode !== 'off' && (
          <div className="tf-grid-2">
            <Slider label="尾迹宽度" value={appearance.tailWidth} defaultValue={DEFAULT_APPEARANCE.tailWidth} min={0.15} max={1} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ tailWidth: value })} />
            <Slider label="尾迹透明度" value={appearance.tailOpacity} defaultValue={DEFAULT_APPEARANCE.tailOpacity} min={0.05} max={1} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ tailOpacity: value })} />
          </div>
        )}
      </CollapsibleGroup>
    </div>
  );
});

interface EffectsPanelProps {
  settings: ProjectSettings;
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
  onTestEffect: () => void;
  canTestEffect: boolean;
}

const EFFECT_CARDS: Array<{ id: Exclude<AppearanceSettings['hitEffect'], 'none'>; label: string; text: string }> = [
  { id: 'phigros', label: 'Phigros', text: '扁平方框、菱形与旋转双弧' },
  { id: 'smoke', label: '烟雾', text: '双色卷云、游丝墨烟与余烬' },
  { id: 'spark', label: '火花', text: '熔金流光针、星芒与电弧' },
  { id: 'ripple', label: '涟漪', text: '三层声波水纹与浮光水珠' },
  { id: 'prism', label: '棱镜', text: '色散六边形与翻滚晶面碎片' },
  { id: 'cyber', label: '脉冲', text: '双旋科技环、激光与频谱条' },
];

export const EffectsPanel = React.memo(function EffectsPanel(props: EffectsPanelProps): React.ReactElement {
  const { appearance } = props.settings;
  const set = (patch: Partial<AppearanceSettings>) => props.onAppearance(patch);
  const currentEffectLabel = appearance.hitEffect === 'none'
    ? '无'
    : (EFFECT_CARDS.find((c) => c.id === appearance.hitEffect)?.label ?? '');
  const hudCount = [
    appearance.showTitle,
    appearance.showArtist,
    appearance.showMeta,
    appearance.showProgress,
    appearance.showWatermark,
    appearance.combo,
  ].filter(Boolean).length;
  return (
    <div className="tf-panel">
      <CollapsibleGroup
        title="击中特效"
        badge={currentEffectLabel}
        action={
          <button
            type="button"
            className="tf-chip-btn"
            onClick={props.onTestEffect}
            disabled={!props.canTestEffect || appearance.hitEffect === 'none'}
            title="在判定线上试放一次击中特效"
          >
            {Icons.spark} 试放特效
          </button>
        }
      >
        <div className="tf-effect-grid">
          {EFFECT_CARDS.map((card) => (
            <button
              type="button"
              key={card.id}
              className={`tf-effect-card ${appearance.hitEffect === card.id ? 'is-active' : ''}`}
              onClick={() => {
                set({ hitEffect: card.id });
                if (props.canTestEffect) {
                  window.setTimeout(() => props.onTestEffect(), 20);
                }
              }}
            >
              <span className={`tf-effect-icon is-${card.id}`} aria-hidden="true">
                <i /><i /><i />
              </span>
              <strong>{card.label}</strong>
              <small>{card.text}</small>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`tf-effect-none ${appearance.hitEffect === 'none' ? 'is-active' : ''}`}
          onClick={() => set({ hitEffect: 'none' })}
        >
          <span>无特效</span>
          <small>命中后直接裁切消失</small>
        </button>
        <Slider label="特效强度" value={appearance.effectIntensity} defaultValue={DEFAULT_APPEARANCE.effectIntensity} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ effectIntensity: value })} />
        <div className="tf-grid-2">
          <Slider label="特效时长" value={appearance.effectDuration} defaultValue={DEFAULT_APPEARANCE.effectDuration} min={0.25} max={1.4} step={0.05} unit="s" display={(v) => `${v.toFixed(2)} s`} onChange={(value) => set({ effectDuration: value })} />
          <Slider label="判定线闪光" value={appearance.hitFlash} defaultValue={DEFAULT_APPEARANCE.hitFlash} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ hitFlash: value })} />
        </div>
        {appearance.renderEngine === 'webgl' && (
          <div className="tf-grid-2">
            <Slider
              label="特效尺寸倍率"
              value={appearance.webglEffectScale}
              defaultValue={DEFAULT_APPEARANCE.webglEffectScale}
              min={0.5}
              max={1.5}
              step={0.05}
              display={(v) => `${Math.round(v * 100)}%`}
              onChange={(value) => set({ webglEffectScale: value })}
            />
            <Slider
              label="3D 粒子密度"
              value={appearance.webglParticleDensity}
              defaultValue={DEFAULT_APPEARANCE.webglParticleDensity}
              min={0}
              max={2}
              step={0.05}
              display={(v) => (v <= 0.02 ? '关闭' : `${Math.round(v * 100)}%`)}
              onChange={(value) => set({ webglParticleDensity: value })}
            />
          </div>
        )}
      </CollapsibleGroup>

      <CollapsibleGroup title="判定线与参考线" badge={appearance.showHitLine ? `${appearance.hitLineWidth}px` : '隐藏'}>
        <Toggle label="显示判定线" checked={appearance.showHitLine} onChange={(value) => set({ showHitLine: value })} />
        {appearance.showHitLine && (
          <div className="tf-grid-2">
            <ColorField label="颜色" value={appearance.hitLineColor} onChange={(value) => set({ hitLineColor: value })} />
            <Slider label="粗细" value={appearance.hitLineWidth} defaultValue={DEFAULT_APPEARANCE.hitLineWidth} min={1} max={10} step={0.5} unit="px" onChange={(value) => set({ hitLineWidth: value })} />
            <Slider label="光晕" value={appearance.hitLineGlow} defaultValue={DEFAULT_APPEARANCE.hitLineGlow} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ hitLineGlow: value })} />
            <Slider label="延伸长度" value={appearance.hitLineExtension} defaultValue={DEFAULT_APPEARANCE.hitLineExtension} min={0} max={1} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ hitLineExtension: value })} />
          </div>
        )}
        <div className="tf-divider" />
        <Toggle label="拍点参考线" checked={appearance.showBeatGuides} onChange={(value) => set({ showBeatGuides: value })} hint="在轨道上显示拍点与小节参考线" />
        {appearance.showBeatGuides && (
          <Slider label="参考线透明度" value={appearance.beatGuideOpacity} defaultValue={DEFAULT_APPEARANCE.beatGuideOpacity} min={0.02} max={0.6} step={0.02} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ beatGuideOpacity: value })} />
        )}
      </CollapsibleGroup>

      <CollapsibleGroup title="画面信息（HUD）" badge={hudCount > 0 ? `已开 ${hudCount} 项` : '关闭'} defaultOpen={false}>
        <div className="tf-toggle-grid">
          <Toggle label="标题" checked={appearance.showTitle} onChange={(value) => set({ showTitle: value })} />
          <Toggle label="艺术家" checked={appearance.showArtist} onChange={(value) => set({ showArtist: value })} />
          <Toggle label="曲谱信息" checked={appearance.showMeta} onChange={(value) => set({ showMeta: value })} />
          <Toggle label="进度条" checked={appearance.showProgress} onChange={(value) => set({ showProgress: value })} />
          <Toggle label="水印" checked={appearance.showWatermark} onChange={(value) => set({ showWatermark: value })} />
          <Toggle label="连击数" checked={appearance.combo} onChange={(value) => set({ combo: value })} />
        </div>
        {appearance.showWatermark && (
          <TextInput label="水印文字" value={appearance.watermark} onChange={(value) => set({ watermark: value })} placeholder="TABFALL" />
        )}
        <div className="tf-grid-2">
          <TextInput label="标题字体" value={appearance.titleFont} onChange={(value) => set({ titleFont: value })} />
          <Slider label="标题大小" value={appearance.titleSize} defaultValue={DEFAULT_APPEARANCE.titleSize} min={0.6} max={1.8} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ titleSize: value })} />
          <Slider label="READY 大小" value={appearance.readyScale} defaultValue={DEFAULT_APPEARANCE.readyScale} min={0.5} max={3} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ readyScale: value })} />
          <Slider label="连击大小" value={appearance.comboScale} defaultValue={DEFAULT_APPEARANCE.comboScale} min={0.5} max={3} step={0.05} display={(v) => `${Math.round(v * 100)}%`} onChange={(value) => set({ comboScale: value })} />
        </div>
      </CollapsibleGroup>
    </div>
  );
});

interface VideoPanelProps extends CommonProps {
  onVideo: (patch: Partial<VideoSettings>) => void;
  onExport: () => void;
  onExportCueSheet: () => void;
  onExportConfig: () => void;
  onImportConfig: () => void;
  onCopyConfig: () => void;
  exporting: boolean;
}

const ASPECT_QUICK = [
  { id: '1080p', label: '16:9', sub: '横屏', width: 1920, height: 1080 },
  { id: 'strip', label: '32:9', sub: '并列横幅', width: 1920, height: 540 },
  { id: 'portrait', label: '9:16', sub: '竖屏', width: 1080, height: 1920 },
  { id: 'square', label: '1:1', sub: '方形', width: 1080, height: 1080 },
] as const;

export const VideoPanel = React.memo(function VideoPanel(props: VideoPanelProps): React.ReactElement {
  const { video, layout } = props.settings;
  const currentResolution = resolutionId(video.width, video.height);
  const [customSize, setCustomSize] = React.useState(currentResolution === 'custom');
  React.useEffect(() => {
    if (resolutionId(video.width, video.height) === 'custom') setCustomSize(true);
  }, [video.width, video.height]);
  const totalMs = resolvedTotalMs(props.loaded, props.durationMs, layout);
  const frames = Math.ceil(totalMs / 1000 * video.fps);
  const estimate = estimateExportBytes(props.settings, totalMs);
  return (
    <div className="tf-panel">
      <CollapsibleGroup title="画幅与分辨率" badge={formatResolution(video.width, video.height)}>
        <div className="tf-aspect-grid">
          {ASPECT_QUICK.map((item) => {
            const active = video.width === item.width && video.height === item.height;
            return (
              <button
                type="button"
                key={item.id}
                className={`tf-aspect-card ${active ? 'is-active' : ''}`}
                onClick={() => {
                  setCustomSize(false);
                  props.onVideo({ width: item.width, height: item.height });
                }}
              >
                <strong>{item.label}</strong>
                <small>{item.sub}</small>
              </button>
            );
          })}
        </div>
        <Select
          label="分辨率预设"
          value={customSize ? 'custom' : currentResolution}
          options={[
            ...RESOLUTIONS.map((entry) => ({
              value: entry.id,
              label: `${entry.label}`,
            })),
            { value: 'custom', label: '自定义尺寸' },
          ]}
          onChange={(value) => {
            if (value === 'custom') {
              setCustomSize(true);
              return;
            }
            setCustomSize(false);
            const entry = RESOLUTIONS.find((resolution) => resolution.id === value);
            if (entry) props.onVideo({ width: entry.width, height: entry.height });
          }}
        />
        {customSize && (
          <div className="tf-grid-2">
            <NumberInput
              label="宽"
              value={video.width}
              min={320}
              max={4096}
              step={2}
              suffix="px"
              onChange={(value) => props.onVideo({ width: Math.min(4096, Math.max(320, Math.round((value || 1920) / 2) * 2)) })}
            />
            <NumberInput
              label="高"
              value={video.height}
              min={320}
              max={4096}
              step={2}
              suffix="px"
              onChange={(value) => props.onVideo({ height: Math.min(4096, Math.max(320, Math.round((value || 1080) / 2) * 2)) })}
            />
          </div>
        )}
      </CollapsibleGroup>

      <CollapsibleGroup title="编码与音轨" badge={`${video.container.toUpperCase()} · ${video.fps}fps`}>
        <div className="tf-grid-2">
          <Segmented
            label="帧率"
            value={String(video.fps)}
            options={[
              { value: '30', label: '30' },
              { value: '60', label: '60' },
            ]}
            onChange={(value) => props.onVideo({ fps: Number(value) })}
          />
          <Segmented
            label="容器"
            value={video.container}
            options={[
              { value: 'mp4', label: 'MP4' },
              { value: 'webm', label: 'WebM' },
              { value: 'png-tar', label: 'PNG 序列' },
            ]}
            onChange={(value) => props.onVideo({ container: value as ExportContainer })}
          />
        </div>
        <Select
          label="画质码率"
          value={video.quality}
          options={[
            { value: 'low', label: '流畅 · 文件更小' },
            { value: 'normal', label: '标准' },
            { value: 'high', label: '高码率' },
          ]}
          onChange={(value) => props.onVideo({ quality: value })}
          hint="MP4 优先 H.264 + AAC（缺 AAC 时自动回退 Opus）；WebM 使用 VP9 + Opus。"
        />
        <Toggle label="包含音轨" checked={video.includeAudio} onChange={(value) => props.onVideo({ includeAudio: value })} hint="无内置伴奏时用 alphaTab 合成器离线渲染" />
        <TextInput
          label="文件名"
          value={video.filename}
          onChange={(value) => props.onVideo({ filename: value })}
          placeholder={props.loaded ? `${props.loaded.meta.title || 'tabfall'}` : 'tabfall'}
        />
      </CollapsibleGroup>

      <CollapsibleGroup title="导出摘要">
        <div className="tf-summary">
          <div><span>成片时长</span><strong>{formatClock(totalMs)}</strong></div>
          <div><span>总帧数</span><strong>{frames.toLocaleString()}</strong></div>
          <div><span>预计体积</span><strong>≈ {formatBytes(estimate)}</strong></div>
          <div><span>声音来源</span><strong>{!video.includeAudio ? '静音' : props.loaded?.meta.hasBackingTrack ? '内置伴奏' : '合成器'}</strong></div>
        </div>
        <button type="button" className="tf-btn is-primary is-block" onClick={props.onExport} disabled={!props.loaded || props.exporting}>
          {Icons.download} {props.exporting ? '正在导出…' : '导出视频 / 透明序列'}
        </button>
        <button type="button" className="tf-btn is-ghost is-block" onClick={props.onExportCueSheet} disabled={!props.loaded}>
          {Icons.download} 导出时间轴 JSON（Baku / Blender 用）
        </button>
        <p className="tf-hint">离线逐帧渲染，不会录屏；PNG 序列打包为无损 RGBA .tar，支持 FFmpeg 一键转 ProRes 4444 透明通道视频。</p>
      </CollapsibleGroup>

      <CollapsibleGroup title="配置方案（复用 / AI 生成）" badge=".tabfall.json">
        <div className="tf-config-actions">
          <button type="button" className="tf-btn is-ghost is-compact" onClick={props.onExportConfig}>
            {Icons.download} 导出配置
          </button>
          <button type="button" className="tf-btn is-ghost is-compact" onClick={props.onImportConfig}>
            {Icons.upload} 导入配置
          </button>
          <button type="button" className="tf-btn is-ghost is-compact" onClick={props.onCopyConfig}>
            {Icons.copy} 复制 JSON
          </button>
        </div>
        <p className="tf-hint">导入 .tabfall.json（或直接拖进页面）即可在网页端还原一致参数，或把 JSON 发给 AI Agent 批量生成同风格视频。</p>
      </CollapsibleGroup>
    </div>
  );
});
