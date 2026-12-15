# Baku / Blender 3D 渲染路径实验归档与重开手册（已封存）

- **状态**：已封存（Archived）
- **归档日期**：2026-12-15
- **决策结论**：停止继续投入 Blender / Baku 离线 3D 管线，后续全面以 **路径 A（TABFALL 内置 Three.js WebGL2 HDR 引擎）** 作为主力生产方案。
- **本文档定位**：既记录封存决策与对比数据，也作为**完整重开手册（Runbook）**——日后若需重启 Blender 路径（例如换用独显或制作特殊 3D 片头），无上下文的新 Agent 可直接按本文档跑通新曲目。

---

## 1. 封存原因

围绕《如果爱.gp》（26.7s，横版传统方向，用于与实拍吉他视频并列构图）完整跑通并迭代四版 Baku/Blender 场景后，得出以下对比结论：

| 维度 | 路径 A（TABFALL WebGL2 HDR） | 路径 B（Baku / Blender 5.3 EEVEE） |
| --- | --- | --- |
| **渲染耗时（1080p, 26.7s）** | **~31 秒**（60 fps，WebCodecs 硬件加速） | **~15.5 分钟**（30 fps，800 帧 EEVEE 逐帧渲染） |
| **调参方式** | 浏览器工作台所见即所得，实时拖拽即时生效 | 修改千行 JS 场景脚本 → 重建 `.blend` → 抽帧验证 → 整段重渲 |
| **手机端可读性与锐度** | 高清纹理字形 + 锐利暗核胶囊，清晰度高 | 3D 几何字形易受景深/辉光/抗锯齿影响，边距与字号调优成本高 |
| **视觉与场景契合度** | 纯虚空流体底 + 精致 Phigros 几何与微粒子，满足频道素材定位 | 拟物 3D 在纯虚空需求下边际收益低，综合观感与成本不成正比 |
| **临时磁盘占用** | 几乎无中间缓存（成片 74 MB @ 60fps） | 3 轮迭代中间 PNG 序列共占 ~4.9 GB（成片 15 MB @ 30fps） |

综合难度、耗时与成片观感，路径 B 在当前集显与频道高频产出场景下投入产出比过低，因此封存。

---

## 2. 本地封存产物与可复用桥接

### 2.1 实验工作区（仓库外）

路径：`/home/cx/文档/Code/guitar-rhythm-game/baku-studio/if-love/`（总计 ~149 MB）

- `build-scene.js`（1,291 行）：最终版（v4）Baku Psychoscript 场景构建脚本（纯虚空 4D 流体墨幕、流光纺锤游标、大号 3D 数字胶囊、平滑音符消融衔接、16 组 × 36 物理弹道火花/重力余烬粒子池）。
- `if-love.blend`（18 MB）：v4 最终版 Blender 5.3 工程文件。
- `如果爱_cinematic_1080p.mp4`（15 MB）：路径 B 最终 1080p30 合成成片（H.264 + AAC 48kHz）。
- `如果爱_webgl2_1080p60.mp4`（74 MB）：同曲目路径 A 1080p60 对照成片。
- `cue-sheet.json` / `audio-envelope.json` / `backing.wav` / `backing-synced.wav`：精准对齐时间轴与伴奏资产。
- `preview-sheet*.png` / `hero-*.png` / `path-a-*.png`：各轮迭代的关键帧对照静帧。
- `render-path-a.mjs`：通过 Playwright + Chrome 自动化调用路径 A 导出的参考脚本。
- 历史三轮中间 PNG 序列目录（`frames/`、`frames-void/`、`frames-phys/`，原占 ~4.9 GB）已于 2026-12-15 清理。

### 2.2 保留在 `tabfall` 仓库内的通用数据桥接

未来重开 Blender，或对接 After Effects / DaVinci Fusion 时可直接复用：

- `core/cue-sheet.ts`：`tabfall.cuesheet.v1` 标准化时间轴 JSON 生成器 + 无依赖 POSIX ustar `.tar` 打包器（同时服务于路径 A 的无损 RGBA PNG 序列导出）。
- `scripts/export-cue-sheet.ts`：命令行提取 GP 文件的 `syncPoints`、伴奏音频自动裁切淡入淡出及逐帧音频能量包络。

---

## 3. 快速重开手册（新 Agent 端到端 Runbook）

按以下 5 步即可用新 `.gp` 曲目跑通完整管线。

### Step 0：检查本机工具链

- **Baku CLI**：`/home/cx/.local/bin/ba`（实验版本 `0.6.1`，内置无头 Blender `5.3.0`，项目地址：`https://github.com/anomalyco/baku`）。
- **依赖字体**：`/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf`（脚本加载 3D 品格数字字体，如系统变更请先确认路径）。
- **硬件备注**：本机为 AMD Radeon 集显（RADV Renoir Vulkan），`BAKU_GPU=auto` 会自动启用 GPU EEVEE；如需核对状态：

```bash
/home/cx/.local/bin/ba --version
/home/cx/.local/bin/ba session.list --pretty
```

### Step 1：从 `.gp` 提取时间轴与对齐伴奏

在 `tabfall/` 目录执行：

```bash
cd /home/cx/文档/Code/guitar-rhythm-game/tabfall
npx tsx scripts/export-cue-sheet.ts \
  "/path/to/song.gp" \
  "/home/cx/文档/Code/guitar-rhythm-game/baku-studio/<song-slug>" \
  0 60 1.5 1.5
```

位置参数说明：`<score-path> <out-dir> [trackIndex] [fps] [leadInSec] [outroSec]`
- `trackIndex`：可选，不传则由 `pickDefaultTrack` 自动选择主吉他轨。
- `fps`：用于计算 `cue-sheet.json` 与 `audio-envelope.json` 的采样帧率（建议传 `60`，`build-scene.js` 会按 `SRC_FPS` 自动重采样到 `RENDER_FPS`）。
- `leadInSec` / `outroSec`：片头预滚与片尾留白秒数，默认均为 `1.5`。

产物：
- `cue-sheet.json`（必需）
- 若 `.gp` 内嵌了伴奏音轨，还会额外生成 `backing.<ext>`、`backing-synced.wav`（已对齐到 `videoTimeMs = 0` 并加 0.35s 淡入 / 0.75s 淡出）；若为 WAV 则额外生成 `audio-envelope.json`。

### Step 2：复制并适配 `build-scene.js`，生成 `.blend` 与抽帧预览

将 `baku-studio/if-love/build-scene.js` 复制到新曲目目录 `baku-studio/<song-slug>/build-scene.js`，按 **第 5.3 节“换曲必改清单”** 调整路径、运镜时间点与预览帧，然后通过 Baku 守护进程执行构建：

```bash
SONG_DIR="/home/cx/文档/Code/guitar-rhythm-game/baku-studio/<song-slug>"
/home/cx/.local/bin/ba --session "<song-slug>" script.run \
  --path "$SONG_DIR/build-scene.js" \
  --root "$SONG_DIR" \
  --timeout_ms 300000 \
  --pretty
```

说明：
- Baku 的 `fs.read` / `fs.write` 只能在 `--root` 目录下读写；`build-scene.js` 内部通过 `fs.read('cue-sheet.json')` 读取同目录资产。
- 脚本执行结束会自动保存 `.blend`、渲染一张 3×2 关键帧预览拼图（`preview-sheet-phys.png`）以及两张 1080p 静帧（`hero-phys-impact.png`、`hero-phys-bend.png`）。
- **强烈建议先看抽帧预览再整段渲染**：若要微调灯光/相机/材质，可直接对已打开的 session 用短小 `script.run` 增量编辑，无需每次重建整个场景。

### Step 3：全量渲染 PNG 序列并合成 MP4

**方式 A（推荐，Baku 一条命令直出带音频 MP4）**：

```bash
SONG_DIR="/home/cx/文档/Code/guitar-rhythm-game/baku-studio/<song-slug>"
/home/cx/.local/bin/ba --session "<song-slug>" render.sequence \
  --out_dir "$SONG_DIR/frames" \
  --chunk_size 20 \
  --encode_mp4 "$SONG_DIR/<song-slug>_cinematic_1080p.mp4" \
  --audio "$SONG_DIR/backing-synced.wav" \
  --pretty
```

- `render.sequence` 会按 `chunk_size` 分块复用 EEVEE depsgraph 和已编译着色器，写入 `frame_####.png`，并直接以 H.264（CRF 20，`yuv420p`）+ AAC 封装成 MP4。
- 长片段建议加 `--background` 转为后台任务，配合 `ba --session "<song-slug>" job.status` / `job.wait` 观察进度。
- 若无伴奏文件，省略 `--audio` 即可。

**方式 B（手动用 FFmpeg 封装已有 PNG 序列，便于自定义码率/CRF）**：

```bash
ffmpeg -y \
  -framerate 30 \
  -i "$SONG_DIR/frames/frame_%04d.png" \
  -i "$SONG_DIR/backing-synced.wav" \
  -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ar 48000 \
  -shortest \
  "$SONG_DIR/<song-slug>_cinematic_1080p.mp4"
```

### Step 4：停止会话与清理缓存

```bash
/home/cx/.local/bin/ba daemon stop "<song-slug>"
# 确认成片无误后清理占空间的逐帧 PNG 目录：
rm -rf "$SONG_DIR/frames"
```

---

## 4. 输入数据契约

### 4.1 `cue-sheet.json`（`schema: "tabfall.cuesheet.v1"`）

核心字段：
- `sync`：
  - `fps`：采样帧率（如 `60`）
  - `hasSyncPoints`：是否成功解析 GP8 真人伴奏同步点
  - `videoStartAudioMs` / `actualLeadInMs` / `videoDurationMs` / `frameCount`：视频时间轴总时长与帧数
- `track`：`index`、`name`、`stringCount`（通常为 `6`）、`tuning`、`noteCount`
- `bars[]`：`index`、`bpm`、`videoTimeMs`、`videoEndTimeMs`
- `notes[]`：
  - `id`、`string`（**1-based，`6` = 高音 E 弦最上方，`1` = 低音 E 弦最下方**）、`fret`、`text`
  - `videoTimeMs`、`videoEndTimeMs`、`videoDurationMs`（已映射到伴奏视频时间轴，直接驱动 3D 位置与动画）
  - `velocity`（0..1）、`voiceIndex`、`keySignature`、`tags[]`
  - `bend`（可选数组：`[{ t: 0..1, value: quarterTones }]`，1 个半音 = 2，全音 = 4）
  - `link`（可选滑音/连音目标：`{ kind, targetFret, targetString, videoTargetTimeMs }`）

### 4.2 `audio-envelope.json`（可选，仅内嵌 WAV 伴奏时生成）

- 字段：`{ fps, sampleRate, videoDurationMs, frameCount, rms: number[], onset: number[] }`
- `rms` 与 `onset` 为归一化 `0..1` 逐帧能量数组，用于驱动相机微呼吸与背景能量脉动。

---

## 5. `build-scene.js` 架构、坐标系与换曲清单

### 5.1 3D 空间坐标系

- **X 轴（时间滚动轴）**：判定基准线（流光纺锤游标）固定在 **`X = 0`**。所有音符与小节线挂在父节点 `ScrollTrack` 下，按 `x = (videoTimeMs / 1000) * SCROLL_SPEED` 排布，`ScrollTrack` 从 `0` 线性向左移动到 `-DURATION_SEC * SCROLL_SPEED`，呈现**传统横版右→左滚动**。
- **Z 轴（六根弦纵向轴）**：通过 `stringZ(str1Based)` 映射到对称区间，`string 6`（高音 E）在最上方（`+Z`），`string 1`（低音 E）在最下方（`-Z`），弦距 `STRING_GAP = 0.78`。
- **Y 轴（景深轴）**：
  - 相机位于 **`Y ≈ -13.4 ~ -16.4`** 朝 `+Y` 看向 `FocusTarget`（`Y = 0`）。
  - 六根弦与音符平面位于 `Y ≈ 0`。
  - 4D 流体墨幕平面位于远景 **`Y = +14.0`**。
  - 粒子与环境虚焦光斑（`VoidMote`）分布在 `Y = -6.0 ~ +11.7`，形成前后景深视差。

### 5.2 脚本 10 段结构导览（共 1,291 行）

| 行号 | 模块 | 关键可调参数 / 说明 |
| --- | --- | --- |
| 20–113 | 顶部配置与数学工具 | `WORK_DIR`、`FONT_PATH`、`RENDER_FPS = 30`、`SCROLL_SPEED = 8.4`、`STRING_GAP = 0.78`、`setBulkKeys`（批量写关键帧） |
| 115–165 | 1. 场景初始化、EEVEE 与 Bloom 合成器 | 1920×1080、`taa_render_samples = 8`、`AgX - Medium High Contrast`、`CompositorNodeGlare`（`Threshold = 0.92`, `Strength = 0.34`, `Size = 0.56`） |
| 166–412 | 2. 自定义属性与材质库 | `gate_e`、`fluid_t`、`str_e_0..5`；`Mat_VoidFluid`（4D 域扭曲噪波墨幕）及发光/半透明材质 |
| 413–491 | 3. 虚空舞台与流光纺锤游标 | `StageRoot`、远景 `fluidVeil`、锥形纺锤基准线与柔光纱（无僵硬矩形、无 6 方块） |
| 492–572 | 4. 六根 3D 能量弦 | `STR_SEGS = 96`、`RING_SIDES = 10`；每根弦带 Bend（推弦弯曲）和 Pluck（拨弦振动）Shape Key |
| 573–850 | 5. 滚动乐谱时间轴 | `ScrollTrack`、小节/拍线、大号圆角 3D 胶囊 + 挤出 `InterDisplay-Bold` 数字、推弦/滑音/连音丝带、过线弹性压缩消融衔接 |
| 851–942 | 6. 弦能量、推弦与流体逐帧动画 | 逐帧计算每根弦的击中能量、推弦形变、拨弦衰减、游标光晕与流体时间 `fluid_t` |
| 943–1122 | 7. 物理弹道火花与余烬粒子池 | `IMPACT_POOL = 16` 组复用池 × `PARTICLES_PER_HIT = 36`（20 速度切向拉伸火花 + 16 重力抛物线余烬 + 1 声波涟漪环） |
| 1123–1142 | 8. 环境虚空虚焦微粒 | 58 颗前景/背景漂浮光斑（`VoidMote_0..57`） |
| 1143–1247 | 9. 轮廓光与电影机运镜 | `SoftKey` + `VoidCyanFill` 面积光；45mm `f/4.0` 景深相机 + `TRACK_TO` 约束 + `camWaypoints` + 音频 RMS 呼吸 |
| 1248–1291 | 10. 保存 `.blend` 与自动出预览图 | 保存 `.blend`，渲染 6 格 `preview-sheet-phys.png` 与 2 张 1080p 静帧 |

### 5.3 换新曲目必改清单

当前 `build-scene.js` 中以下 5 处与《如果爱》强绑定，换曲目时必须同步修改（或重构为读取 `params`）：

1. **`WORK_DIR`（第 20 行）** 与 **`blendPath`（第 1251 行）**：改为新曲目目录及 `.blend` 文件名。
2. **`audio-envelope.json` 读取（第 24 行）**：如果新 `.gp` 没有内嵌 WAV 伴奏，不会生成 `audio-envelope.json`，需加 `fs.exists('audio-envelope.json')` 兜底（退化为全 0 数组）。
3. **`camWaypoints`（第 1188–1199 行）**：当前按《如果爱》26.7s 的乐句高潮手写 9 个机位时间点；新曲目应按新时长或段落节奏重新分布（至少保证最后一行使用 `DURATION_SEC`）。
4. **`previewFrames`（第 1254–1261 行）**：当前写死了 6 个毫秒时间点（`5200, 9835, ...`），换曲目应改为从 `cue.notes` 中选取代表性击中/推弦时刻或等分采样。
5. **总帧数与性能预算**：在 AMD 集显上 1080p EEVEE（8 samples）约 **1.15 秒/帧**（800 帧 ≈ 15.5 分钟）。若新曲目超过 1 分钟，建议先用 `percentage: 50` 或缩短区间做预览确认。

---

## 6. 四轮迭代演进与未来重开建议

- **v1–v2（拟物指板舞台版）**：带拟物暗色指板与较强辉光；问题为指板干扰并列构图、光污染晃眼、数字偏小。
- **v3（纯虚空流体版）**：移除指板改为纯虚空 4D 流体墨幕，降低高光频闪；问题为基准线仍偏僵硬且带 6 个方块、数字与胶囊边框间留白过多、3D 下 Phigros 方框显廉价且音符过线突兀消失。
- **v4（物理火花最终封存版，即当前 `build-scene.js`）**：基准线重塑为流光纺锤、放大数字填满胶囊、替换 Phigros 为 3D 弹道火花+重力余烬粒子池、加入音符过线弹性拉伸消融衔接。

**若日后重开本路径，建议优先做的 3 项升级**：
1. **透明通道叠层输出**：在 `build-scene.js` 中关闭远景流体平面并设 `sc.render.film_transparent = true`、`sc.render.image_settings.color_mode = 'RGBA'`，直接输出透明背景 PNG 序列供剪辑软件与真人演奏合成。
2. **脚本参数化**：将 `WORK_DIR`、时长、运镜、色调改由 `ba script.run --params '{...}'` 传入，脱离单曲硬编码。
3. **独显 / 云端渲染**：在 NVIDIA/AMD 独显环境下可将 `RENDER_FPS` 提升至 `60` 并显著压缩单曲渲染时间。

---

## 7. Blender 5.3 / Baku 技术踩坑备忘

1. **GP8 真人伴奏同步**：必须通过 `alphaTab.midi.MidiFileGenerator.generateSyncPoints(raw)` 解析真实同步点，不能仅按标称 BPM 匀速计算（《如果爱》实际演奏速度在 75.4–83.5 BPM 间自然波动）。
2. **alphaTab 弦号顺序**：`note.string === 6` 为高音 E 弦（传统横版六线谱最上方），`note.string === 1` 为低音 E 弦（最下方）。
3. **相机 `TRACK_TO` 约束**：`track_axis = 'TRACK_NEGATIVE_Z'` 必须搭配 `up_axis = 'UP_Y'`（使用 `'UP_Z'` 会导致旋转失效渲染黑屏）。
4. **避免 EEVEE 每帧重编译着色器**：驱动 Shader 动态时间变量时，须用 `ShaderNodeAttribute`（`attribute_type = 'VIEW_LAYER'`）读取已设关键帧的 `scene['prop']` 浮点属性（初始值需为非整数如 `0.5`，否则 Blender 可能按整型创建）。
5. **Blender 5.3 合成器 API**：通过 `scene.compositing_node_group = comp` 挂载 `CompositorNodeTree`；`CompositorNodeGlare` 通过输入插槽配置 `Type = 'Bloom'`、`Quality = 'Medium'`、`Threshold`、`Strength`、`Size`。
6. **透明材质去噪点**：EEVEE 默认透明混合模式为 `DITHERED`（会产生颗粒噪点），柔光纱/辉光平面需显式设置 `mat.surface_render_method = 'BLENDED'`。
7. **平面缩放轴向**：`primitive_plane_add` 创建时位于本地 XY 平面，应先 `scale = [width, height, 1.0]` 并 `bpy.ops.object.transform_apply({ scale: true })`，再执行朝向旋转。
8. **Baku VM 边界**：`ba script.run` 运行在内置 Psychoscript（JavaScript）VM 中，**无 Python 运行时**，全局提供 `D`（`bpy.data`）、`C`（`bpy.context`）、`bpy`、`ba`、`fs`、`params`；GPU 会话中必须使用 `await ba.render.frame` / `ba.render.sequence`，禁止直接调用 `bpy.ops.render.render`。
