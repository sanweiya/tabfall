# TABFALL · 音游谱面视频工坊

把 Guitar Pro / MusicXML 曲谱变成**音游风格六线谱视频**：支持**竖版下落**与**横版传统**两种方向，以及**Canvas 2D（经典）**和**WebGL2 电影光影（Three.js HDR）**双渲染引擎，提供 6 款击中特效、推弦动画、声部/调性配色与透明通道背景，全部在浏览器本地离线导出 MP4 / WebM 或无损 RGBA PNG 序列（`.tar`）。

**在线试用**：<https://sanweiya.github.io/tabfall/>（GitHub Pages，每次推送到 `main` 自动重新部署；纯前端运行，零本地软件依赖）

## 它是什么

- **解析**：alphaTab 1.9 负责读取 `.gp3/.gp4/.gp5/.gpx/.gp/.gp7/.gp8/.musicxml/.mxl`，也支持 `.alphatex`。
- **音频**：alphaTab 播放内置伴奏（保留 GP8 `syncPoints` 真人同步点）；没有伴奏时用 Sonivox 音色库实时合成。预览和导出共用同一套音频时钟。
- **画面**：不使用 alphaTab 的制谱 SVG 排版，而是把 alphaTab 解析出的 played-order tick（已处理反复、跳跃、速度变化）投影到自制音游轨道上，做到“音符占用长度 = 书写时值”。提供两套引擎：
  - **Canvas 2D（经典）**：高锐度纯矢量排版，完整支持透视变形、近距离形状合并、6 款经典 2D 特效与图例/角标。
  - **WebGL2 电影光影（Three.js）**：实时 HDR Bloom 辉光、纯虚空动态流体墨幕、流光纺锤判定线、大号高可读 3D 胶囊音符、物理震弦/推弦与 3D 微粒子；不支持 WebGL2 时自动静默回退至 Canvas 2D。
- **导出**：逐帧调用与预览同一套确定性渲染器，用 WebCodecs + Mediabunny 离线封装 MP4/WebM，或打包为无损 RGBA PNG 序列（`.tar`），不是录屏。

## 功能

| 需求 | 实现 |
|---|---|
| 双引擎渲染 | `Canvas 2D（经典）` 与 `WebGL2 电影光影` 实时切换；WebGL2 含 HDR 辉光、3D 电影倾角、光学色散、虚空流体浓度、特效尺寸倍率与 3D 粒子密度滑块。 |
| 竖版 & 横版传统 | 支持**竖版下落**（六弦竖排、自上而下）与**横版传统**（与传统吉他六线谱一致：高音弦在上、音符从右向左滚动），全部音游特效与推弦动画均适配双向。 |
| 音频同步 | alphaTab `timePosition` 是唯一时间基准；带内置伴奏的 GP 文件按 `syncPoints` 原生速率截取对齐，无伴奏时用合成器离线合成。 |
| 只显示谱线和数字 | 不画小节线、符杆、休止符、谱号、歌词，也无冗余轨道底板与舞台光效；数字始终保持正向。可选拍点参考线与 HUD（默认全关，便于干净视频素材叠加）。 |
| 6 款击中特效 | `Phigros`、`烟雾`、`火花`、`涟漪`、`棱镜`、`脉冲` 与 `无`，在 Canvas 2D 与 WebGL2 中均具备独立视觉表现；跨分辨率严格线性缩放，预览与导出逐帧一致。 |
| 音符配色模式 | 三选一：**不区分颜色**（统一主色）、**按声部区分**（读取 GP Voicing，高/低声部异色）、**按调性区分**（读取每小节调号，歌曲变调自动切换色盘）。 |
| 推弦与技巧表现 | 解析完整推弦曲线（含预推、回落与跨延音线合并），实时绘制弯曲推弦缎带、琴弦偏移与张力光效；支持泛音菱形、击勾弦/滑音连接、和弦横桥与时值尾迹。 |
| 平滑算法 | 本地预测音频时钟 + 一阶低通 + 预读补偿；只平滑画面滚动，不影响音频、判定和击中时刻。 |
| 时值长度与高速滚动 | 默认按拍子（tick）线性排布（4 分音符 = 4 个 16 分音符），每拍长度最高 `720 px/拍`；可选按时间线性排布，速度最高 `2400 px/s`。 |
| 纯黑 & 透明通道叠加 | 支持**渐变**（WebGL2 含动态虚空流体）、**纯黑**（`#000` + 四边淡出到 0，适于滤色叠加）与**透明通道**（真 RGBA Alpha，搭配 PNG 序列可直接拖入达芬奇 / PR / AE 并列合成）。 |
| 透视视图 | 轨道平面可绕水平或垂直轴旋转，角度 -60°~+60° 可调；近端归一化不放大不裁切，只收窄远端。 |
| 外部管线桥接 | 内置 `tabfall.cuesheet.v1` 时间轴 JSON 导出（供外部 DCC/合成软件复用）。 |

## 快速开始

日常在浏览器使用**无需安装任何本地软件**（直接打开线上 Pages 即可）。本地开发与运行要求 Node.js ≥ 18：

```bash
npm install
npm start           # 构建并启动 http://127.0.0.1:4175/
```

端口默认是 **4175（HTTP）/ 4176（HTTPS）**（刻意避开同级项目占用的 4173）；换端口用 `PORT=4178 npm start`（HTTPS 用 `TLS_PORT`）。

局域网远程访问并需要导出视频时，用 HTTPS：

```bash
npm run cert        # 生成自签名证书（自动包含本机 LAN IPv4）
npm start           # 同时开启 http://<LAN-IP>:4175 和 https://<LAN-IP>:4176
```

浏览器首次打开 HTTPS 提示证书不受信任时，点“高级 → 继续前往”即可建立安全上下文，使 WebCodecs 导出与音频引擎可用。

也可以分开执行：

```bash
npm run build       # 只构建到 dist/
npm run serve       # 只启动静态服务（默认同时尝试 4176 HTTPS，缺证书时自动跳过）
npm run typecheck
npm test
```

**必须通过 http(s) 访问**，不要直接双击 `dist/index.html`：alphaTab 需要 fetch worker、字体和音色库，`file://` 会被浏览器拦截。

打开页面会自动载入内置原创示例 `Neon Run`（AlphaTex）。点击「打开曲谱」或把 GP 文件拖进窗口即可替换。

## 浏览器兼容性

| 浏览器 | 预览与调参（Canvas 2D / WebGL2） | 导出 MP4（H.264） | 导出 WebM（VP9） | 导出透明 PNG 序列（`.tar`） |
|---|---|---|---|---|
| **Chrome / Edge**（94+，推荐） | 完整支持 | 完整支持（Win/Mac 为 AAC；Linux 回退 Opus） | 完整支持 | 完整支持 |
| **Firefox**（130+） | 完整支持 | 视系统编解码器而定（无 AAC 时自动回退 Opus，或提示改用 WebM） | 完整支持 | 完整支持 |
| **Safari**（macOS / iOS 16.4+） | 完整支持 | 支持（移动端受内存限制，不建议长视频高分辨率导出） | 不支持 VP9 编码 | 完整支持 |
| **无 WebGL2 设备** | 自动回退 Canvas 2D | 视浏览器 WebCodecs 能力 | 同左 | 完整支持 |

> - MP4 / WebM 导出依赖 **WebCodecs**，需在 HTTPS（如 GitHub Pages）或 `http://127.0.0.1` / `localhost` 下运行。
> - 无损 RGBA **PNG 序列（`.tar`）** 不依赖 WebCodecs，几乎所有现代浏览器均可导出；长视频高帧率下内存占用较高，建议短片段或 `32:9 并列横幅 (1920×540)` 使用。

## 部署

线上版本由 GitHub Actions 自动构建并发布到 GitHub Pages：

- **地址**：<https://sanweiya.github.io/tabfall/>
- **触发**：推送到 `main`，或在 Actions 页面手动 `Run workflow`（`gh workflow run "Deploy to GitHub Pages"`）。
- **流程**：`npm ci` → `npm run typecheck` → `npm test` → `npm run build` → 上传并部署 `dist/`。
- **子路径**：项目站点位于 `/tabfall/` 下，所有入口采用相对路径与 `document.baseURI`，无需额外 basePath 配置。

## 使用

1. **载入**：拖入 `.gp*` / `.musicxml` / `.alphatex`。曲谱全程在本地解析，不会上传。
2. **选轨道**：右侧轨道下拉显示弦数、音符数及首音时刻；长前奏轨道提供「跳到首音」按钮。
3. **预览**：播放 / 暂停、`Home` 重开、方向键 ±1 秒、拖动进度条（带音符密度热力条）。
4. **调外观**：「布局 / 外观 / 特效 / 视频」四个页签。所有改动实时生效并自动保存到 `localStorage`（背景图仅保留在当前会话）。
5. **推荐并列构图素材流程**：在「外观」选择 `电影黑金 · 3D`（或 `透明叠层 · 素材`）预设 →「布局」切到 `横版传统` → 按需微调 `每拍长度`、`音符大小`、`弦距高度` 与 WebGL2 辉光/流体/粒子滑块 → 导出 `1080p`、`4K` 或 `32:9 并列横幅` 视频/透明序列。
6. **折叠侧栏与曲谱卡**：可折叠顶部曲谱卡片，或收起整个右侧边栏进入宽幅影院预览，折叠状态保存在本地。

### 快捷键

| 键 | 动作 |
|---|---|
| `Space` | 播放 / 暂停 |
| `Home` | 从头开始（带预备时间） |
| `←` / `→` | 后退 / 前进 1 秒 |
| `E` | 打开导出对话框 |

## 关键设计

### 竖版与横版六线谱

- **竖版下落**：横向六线谱顺时针转 90°，时间轴自上而下，高音弦（alphaTab 弦号 `6`）默认在右侧，数字保持正向。
- **横版传统**：保留传统吉他六线谱排布，高音弦（`string === 6`）在上、低音弦（`string === 1`）在下，静止判定线在左侧，音符从右向左过线，数字保持正向，全部音游动效、连线与推弦动画保持一致。

Canvas 2D 轨道绘制顺序：背景 → 弦线 → 可选拍点参考线 → 时值尾迹 / 推弦缎带 → 连接/和弦横桥 → 音符 → 判定线 → 击中特效 → HUD。`drawLaneFrame()`（Canvas 2D）与 `WebGLLaneRenderer.renderFrame()`（WebGL2）均为预览与导出共用的确定性绘制入口。

### tick 投影与时值

`core/score-data.ts` 遍历 alphaTab 的 played-order tick lookup：

- 反复、反复次数、跳跃均由 alphaTab 解析后的 `MasterBarTickLookup` 表示；
- tie 目的地合并到起点音符，时值与推弦曲线（`bendPoints`）一并累加合并；
- 每个音符记录 `tick / endTick / timeMs / endTimeMs / string / fret / voiceIndex / keySignature / keySignatureType / tags / link / bendPoints`。

默认布局 `spacing: 'beat'` 下：

```text
y = hitY - (note.tick - visualTick) * pxPerTick   // 竖版（横版沿 X 轴镜像）
pxPerTick = pxPerBeat / 960
```

4 分音符（960 tick）严格是 16 分音符（240 tick）的 4 倍长度，不受曲速变化影响；切到 `spacing: 'time'` 后则每秒距离固定。

### 平滑

实现分两层：

1. **本地预测时钟**：每帧按墙钟时间前进，再用 `api.timePosition` 做缓慢修正；拖动进度或跳段时直接对齐。
2. **显示位置一阶滤波 + 预读**：

```text
tau       = 0.02 + 0.34 * strength²
lookahead = tau * factor(mode)          // off 0 / 保守 0.6 / 标准 0.9 / 激进 1.0
target    = position(audioTime + lookahead)
visual   += (target - visual) * (1 - exp(-dt / tau))
```

音频时间、tick、判定和特效时间戳完全不受滤波影响。

### 预备拍与时间轴

视频时间轴从 `-leadIn` 开始：前 `leadIn` 秒用负时间外推（`tickAtTimeUnclamped`）让音符提前入场，音频在 `scoreTime = 0` 开始，末音后保留 `outro` 秒尾奏留白。预览与导出使用同一套外推逻辑。

### 泛音、推弦与技巧连接

- **推弦动画**：读取曲谱推弦采样点（含预推、单推、推放与跨延音线），绘制弯曲的推弦音高缎带，并在击中持续期间动态拉弯对应琴弦与叠加张力光效。
- **泛音菱形**：`Note.isHarmonic` 标记为 `harmonic`，渲染时自动覆写为菱形（可关闭）。
- **击勾弦 / 连音 / 滑音连接**：按 played-order occurrence 映射到目标音符；Canvas 2D 下同弦近距离连接音默认合并为连续形体，远距离支持缎带/细线/虚线。

### 击中与特效

判定使用**原始音频时钟**（非平滑画面位置）。Canvas 2D 下判定线同时作为遮罩裁切过线音符；WebGL2 下音符以平滑渐变淡入流光纺锤判定线并触发 3D 几何特效与微粒子爆发。所有粒子采用固定整数种子生成，预览与导出逐帧一致，并按画布基准单位 `unit` 严格线性缩放。

### 音频与导出

- **预览**：alphaTab `EnabledAutomatic` 播放器，`api.timePosition` 驱动时间轴；多轨默认 `changeTrackSolo` 只播当前轨。
- **视频导出**：先离线生成 48 kHz 立体声音轨（内置伴奏按 `MidiFileGenerator.generateSyncPoints()` 原生速率截取，不拉伸音高；无伴奏时合成器独奏选中轨），再逐帧离线渲染并用 WebCodecs + Mediabunny 封装，导出前自动做峰值限制防削波。
- **PNG 序列导出**：逐帧 `canvas.toBlob('image/png')` 并用内置无依赖 POSIX ustar 打包器输出 `.tar`，同时包含完整 RGBA 透明通道。

| 容器 | 视频 | 音频 |
|---|---|---|
| MP4 | H.264（avc1） | AAC；无 AAC 编码器时自动回退 Opus 并在结果页提示 |
| WebM | VP9（回退 VP8） | Opus |
| PNG 序列（`.tar`） | 无损 RGBA PNG 逐帧序列 | 不含音轨（适于 NLE 合成） |

## 自定义一览

- **布局**：谱面方向（竖版下落 / 横版传统）、拍/时间基准、每拍长度（50–720 px）或下落速度（80–2400 px/s）、平滑强度、预读补偿、判定线高度/预视区间、弦距高度/轨道宽度、垂直/水平偏移、音符大小、透视视角（关闭/纵向/横向）与角度、预备时间、尾奏留白。
- **外观**：8 套主题预设（含 `电影黑金 · 3D` 与 `透明叠层 · 素材`）；渲染引擎切换（Canvas 2D / WebGL2 电影光影）；WebGL2 专属参数（HDR 辉光、3D 电影倾角、光学色散、虚空流体浓度）；背景模式（渐变 / 纯黑 / 透明通道）、背景色/背景图、轨道辉光；弦线颜色/粗细/透明度/弦序/弦名/弦号；音符外形（胶囊/圆/方/菱形/纯数字）、配色模式（统一 / 按声部 Voicing / 按 12 调性）、宽高/圆角/描边/辉光/字体、泛音菱形、和弦横桥、技巧角标；推弦动画与轨迹、连音/滑音连接、近距离合并与远距离连线样式、时值尾迹。
- **特效**：6 款击中特效（Phigros / 烟雾 / 火花 / 涟漪 / 棱镜 / 脉冲）+ 无、特效强度、时长、判定线闪光、WebGL2 特效尺寸倍率与 3D 粒子密度、试放特效；判定线与拍点参考线；HUD 各项开关（默认全关）及字号。
- **视频**：16:9（1080p / 4K / 720p）、32:9 并列横幅（1920×540）、9:16、1:1、4:5、自定义尺寸；30/60 fps；MP4 / WebM / PNG 序列；流畅/标准/高码率；含音轨开关；文件名；时间轴 JSON 导出。

## 目录

```text
index.html
src/
  main.tsx              入口
  App.tsx               工作台外壳、播放/导出状态
  panels.tsx            四个设置页签
  ui/controls.tsx       滑块、开关、颜色等控件
  storage.ts            localStorage 迁移 / 格式化 / 密度条
  app.css               全部 UI 样式
core/
  score-data.ts         alphaTab 模型 -> 音符事件（含声部、调性、推弦、连接）
  timeline.ts           tick/ms 映射、反复、平滑滤波器
  engine.ts             alphaTab 播放器、预览循环、双引擎调度、命中判定
  export-video.ts       WebCodecs 离线导出（MP4 / WebM）与 RGBA PNG-TAR 导出
  cue-sheet.ts          tabfall.cuesheet.v1 时间轴 JSON 生成与 POSIX TAR 打包
  render/lane.ts        Canvas 2D 音游轨道渲染器与 HUD 叠层
  render/webgl.ts       Three.js WebGL2 HDR 电影光影渲染器
  render/effects.ts     Canvas 2D 6 款击中特效
  types.ts              设置、预设与数据模型
  demo.ts               内置示例 AlphaTex
vendor/                 alphaTab worker/core、Bravura、Sonivox
scripts/                esbuild 构建、静态服务器、自签证书、CLI cue-sheet 导出
samples/                原创 GP7 测试夹具
tests/                  单元测试与浏览器冒烟（firefox-e2e.mjs / e2e.mjs）
AGENTS.md               维护说明（红线与索引）
docs/                   截图与实验归档（含已封存的 baku-blender-archive.md）
docs/agents/            环境 / 不变式 / 工作流 / 已知问题分册
```

## 开发与测试

```bash
npm run typecheck
npm test                 # 32 项单元测试（解析、反复、tie、推弦、声部/调性、横版、缩放、cue-sheet/TAR 等）
npm run build
```

单元测试使用 `samples/tabfall-*.gp`（由 `tests/make-fixtures.ts` 从内置 AlphaTex 生成的原创 GP7 夹具）。

浏览器冒烟测试默认走**本机 Firefox + geckodriver**：

```bash
npm run build
npm run serve                # 终端 1，默认 http://127.0.0.1:4175/
npm run test:firefox         # 终端 2；需要时自动拉起 geckodriver
```

若使用 Chrome / Chromium，也可运行 Playwright 通道：

```bash
CHROMIUM_PATH=/usr/bin/google-chrome TABFALL_URL=http://127.0.0.1:4175/ node tests/e2e.mjs
```

如需重新生成 GP 夹具：

```bash
npx tsx tests/make-fixtures.ts
```

## 已知限制

- 一次只显示/播放一个轨道；切换轨道会保留当前播放位置。
- 只做六线谱投影，不显示标准五线谱、歌词、和弦图、反复记号等制谱信息。
- WebGL2 引擎目前重点覆盖核心音游表现，`弦名/弦号`、`技巧角标`、`近距离合并形状`、`远距离虚线样式` 仅在 Canvas 2D 下生效。
- 没有片段裁剪；长前奏会按曲谱完整进入视频，可用「跳到首音」先预览主段。
- 背景图不写入 localStorage（避免配额超限），刷新后需重新选择。
- 透明 PNG 序列（`.tar`）在浏览器内存内打包，长曲目高分辨率导出建议改用 MP4 / WebM 或纯黑底叠加。
- 音频合成质量取决于 Sonivox 音色库和曲谱的 MIDI 信息。

## 第三方组件与许可

- [alphaTab](https://www.alphatab.net/) 1.9.0 — MPL-2.0（解析、播放、MIDI 生成、音频导出）。许可文件：`vendor/alphaTab-LICENSE`。
- [Three.js](https://threejs.org/) — MIT（WebGL2 电影光影渲染与 HDR Bloom 后处理）。
- [Bravura](https://github.com/steinbergmedia/bravura) SMuFL 字体 — SIL Open Font License 1.1（`vendor/font/`）。
- [Sonivox](https://github.com/pschatzmann/sonivox) SoundFont — 见 `vendor/soundfont/LICENSE`。
- [mediabunny](https://mediabunny.dev/) — MPL-2.0（MP4/WebM 封装）。
- 平滑参数与“只滤波画面、不滤波音频”的设计参考了同级项目 `dynamic-guitar-tab`（Duck Score Motion）的横向镜头实现；本工具的音游投影、WebGL2 渲染和导出管线为独立实现。

alphaTab 是 alphaTab 项目的名称；本工具与 alphaTab 官方无隶属关系。
