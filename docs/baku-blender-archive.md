# Baku / Blender 3D 渲染路径实验归档（已封存）

- **状态**：已封存（Archived）
- **归档日期**：2026-12-15
- **决策结论**：停止继续投入 Blender / Baku 离线 3D 管线，后续全面以 **路径 A（TABFALL 内置 Three.js WebGL2 HDR 引擎）** 作为主力生产方案。

---

## 1. 封存原因

本次围绕《如果爱.gp》（26.7s，横版传统方向，用于与实拍吉他视频并列构图）完整跑通并迭代了四版 Baku/Blender 场景后，得出以下结论：

| 维度 | 路径 A（TABFALL WebGL2 HDR） | 路径 B（Baku / Blender 5.3 EEVEE） |
| --- | --- | --- |
| **渲染耗时（1080p, 26.7s）** | **~31 秒**（60 fps，WebCodecs 硬件加速） | **~15.5 分钟**（30 fps，800 帧 EEVEE 逐帧渲染） |
| **调参方式** | 浏览器工作台所见即所得，实时拖拽即时生效 | 修改千行 JS 场景脚本 → 重建 `.blend` → 抽帧验证 → 整段重渲 |
| **手机端可读性与锐度** | 高清纹理字形 + 锐利暗核胶囊，清晰度高 | 3D 几何字形易受景深/辉光/抗锯齿影响，边距与字号调优成本高 |
| **视觉与场景契合度** | 纯虚空流体底 + 精致 Phigros 几何与微粒子，满足频道素材定位 | 拟物 3D 在纯虚空需求下边际收益低，综合观感与成本不成正比 |
| **临时磁盘占用** | 几乎无中间缓存（成片 74 MB @ 60fps） | 3 轮迭代中间 PNG 序列共占 ~4.9 GB（成片 15 MB @ 30fps） |

综合难度、耗时与成片观感，路径 B 投入产出比过低，因此归档封存。

---

## 2. 实验环境与本地封存产物

- **测试曲目**：`/home/cx/桌面/如果爱.gp`（方大同《如果爱》，Jazz Guitar，8 小节，74 音符，5 推弦，7 滑音，2 连音，内嵌 35.72s 未压缩 WAV 伴奏 + 14 个 GP8 `syncPoints`）
- **工具链**：Baku `0.6.1`（`/home/cx/.local/bin/ba`）内置 Blender `5.3.0`，硬件为 AMD Radeon 集显（RADV Renoir Vulkan）
- **本地封存目录**：`/home/cx/文档/Code/guitar-rhythm-game/baku-studio/if-love/`
  - `build-scene.js`：最终版（v4）场景构建脚本（纯虚空 4D 流体墨幕、流光纺锤游标、大号 3D 数字胶囊、平滑音符消融衔接、16 组 × 36 物理弹道火花/重力余烬粒子池）
  - `if-love.blend`（18 MB）：最终版 Blender 工程文件
  - `如果爱_cinematic_1080p.mp4`（15 MB）：路径 B 最终 1080p30 合成成片（H.264 + AAC 48kHz）
  - `如果爱_webgl2_1080p60.mp4`（74 MB）：同曲目路径 A 1080p60 对照成片
  - `cue-sheet.json` / `audio-envelope.json` / `backing.wav` / `backing-synced.wav`：精准对齐时间轴与伴奏资产
  - `render-path-a.mjs`：通过 Playwright + Chrome 自动化调用路径 A 导出的参考脚本
  - `frames/`、`frames-void/`、`frames-phys/`：三轮历史渲染的 PNG 逐帧序列（合计约 4.9 GB；如需释放磁盘空间可直接删除这三个目录，不影响工程脚本与成片）

---

## 3. 保留的可复用能力

尽管 Blender 渲染路径已封存，但本次搭建的通用数据桥接能力仍保留在 `tabfall` 仓库中，未来若需对接 After Effects、DaVinci Fusion 或重开 Blender 时可直接复用：

- `core/cue-sheet.ts`：`tabfall.cuesheet.v1` 标准化时间轴 JSON 生成器 + 无依赖 POSIX ustar `.tar` 打包器（同时服务于路径 A 的无损 RGBA PNG 序列导出）
- `scripts/export-cue-sheet.ts`：命令行提取 GP 文件的 `syncPoints`、伴奏 WAV 自动裁切淡入淡出及逐帧音频能量包络

---

## 4. Blender 5.3 / Baku 技术踩坑备忘（供日后参考）

1. **GP8 真人伴奏同步**：必须通过 `alphaTab.midi.MidiFileGenerator.generateSyncPoints(raw)` 解析真实同步点，不能仅按标称 BPM 匀速计算（本曲实际演奏速度在 75.4–83.5 BPM 间自然波动）。
2. **alphaTab 弦号顺序**：`note.string === 6` 为高音 E 弦（传统横版六线谱最上方），`note.string === 1` 为低音 E 弦（最下方）。
3. **相机 `TRACK_TO` 约束**：`track_axis = 'TRACK_NEGATIVE_Z'` 必须搭配 `up_axis = 'UP_Y'`（使用 `'UP_Z'` 会导致旋转失效渲染黑屏）。
4. **避免 EEVEE 每帧重编译着色器**：驱动 Shader 动态时间变量时，须用 `ShaderNodeAttribute`（`attribute_type = 'VIEW_LAYER'`）读取已设关键帧的 `scene['prop']` 浮点属性（初始值需为非整数如 `0.5`）。
5. **Blender 5.3 合成器 API**：通过 `scene.compositing_node_group = comp` 挂载 `CompositorNodeTree`；`CompositorNodeGlare` 通过输入插槽配置 `Type = 'Bloom'`、`Quality = 'Medium'`、`Threshold`、`Strength`、`Size`。
6. **透明材质去噪点**：EEVEE 默认透明混合模式为 `DITHERED`（会产生颗粒噪点），柔光纱/辉光平面需显式设置 `mat.surface_render_method = 'BLENDED'`。
7. **平面缩放轴向**：`primitive_plane_add` 创建时位于本地 XY 平面，应先 `scale = [width, height, 1.0]` 并应用缩放，再执行朝向旋转。
