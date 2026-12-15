# 不变式

改代码前先读与你要动的那一块对应的条目。这些都是踩过坑之后定下来的，不是风格偏好。

## 渲染

- **预览与导出共用同一套渲染器**：Canvas 2D 共用 `core/render/lane.ts` 的 `drawLaneFrame`，WebGL2 共用 `core/render/webgl.ts` 的 `WebGLLaneRenderer.renderFrame`。视觉改动必须同时影响两条路径；导出只允许分辨率/帧率不同。WebGL2 渲染器所有动效（流体、震弦、特效、粒子）必须仅由 `clockMs` / `visualTick` 与固定整数种子确定性算出，严禁依赖 `Date.now()` 或 `Math.random()`；当环境不支持 WebGL2 或初始化异常时，必须自动静默回退到 Canvas 2D。
- **双方向一致（竖版下落 / 横版传统）**：数字在两种方向下都保持正向，不画小节线、符杆、休止符；已移除「舞台光效」与「轨道底板」，不要加回。横版传统模式（`orientation: 'horizontal'`）下 alphaTab `string === 6`（高音 E）在最上方、`string === 1`（低音 E）在最下方，静止判定线在左侧，音符从右向左滚动。
- **每帧扫描是窗口化的，窗口边界有语义，别改回线性全扫**：可见音符用二分定位起点，下界必须减去全曲最长音符尾巴（`scanBounds().noteSpan*`，尾巴能比头晚一个全长）；链接窗口下界要覆盖“源已命中、目标还在判定线上方/右方长出”的链接（取 `min(可视下界, clock - linkSpan)`），上界是判定线外侧 8 noteH。**`planMergedGroups` 返回缓存共享对象**：按 notes 数组 + spacing/appearance/geometry 缩放做键，任何新读入的设置字段都必须进 `mergedPlanKey`，且调用方不得改写返回值。合并组组内按 tick 排序是**端点裁切的前提**，乱了排序裁切就会漏画。
- **音符配色模式**：支持 `uniform`（统一主色）、`voice`（按 GP Voicing `voiceIndex` 分色）、`key`（按小节调号 `keySignature` / `keySignatureType` 分色）；旧本地存储里的 `accent` 需在 `storage.ts` 迁移为 `uniform`。
- **推弦动画（`showBendEffects`）**：`core/score-data.ts` 在合并延音线（tie）的同时合并并归一化 `bendPoints`；Canvas 2D 与 WebGL2 在启用推弦效果时均需根据当前推弦曲线绘制弯曲音高缎带、实时偏转对应琴弦并施加张力光效。
- **泛音 / 技巧连接**：泛音形状由 `resolvedNoteShape()` 覆盖为菱形（可关）；连接目标必须取 alphaTab 的 `slideTarget` / `hammerPullDestination` / `slurDestination` 模型指针，按 played-order occurrence 映射，只有目标被 tie 合并时才回退到同弦下一个音符。
- **近距离合并形状（Canvas 2D）**：`planMergedGroups()` 只在同弦、非泛音/非纯数字、中心距 <= `mergeDistance × noteH` 时合并；合并组由 `drawMergedBodies()` 画唯一形体，组内音符只画数字。远距离/跨弦/泛音仍走 `drawNoteLinks()`。不要按时间阈值硬编码，距离要用当前布局的像素。合并形体必须复用单音符的辉光逻辑。
- **特效跨分辨率线性缩放**：`HitEffects`（Canvas 2D）与 `WebGLLaneRenderer`（WebGL2）中所有击中特效半径、线宽与粒子散布距离都必须按画布基准单位 `geometry.unit` 线性缩放，确保预览画布、1080p 与 4K 导出观感严格一致（`tests/fixes.test.ts` 已锁住 Phigros 比例测试）。
- **判定线遮罩（Canvas 2D）**：音符过线后必须继续绘制并由判定线裁切，不能在 `hit` 时立刻跳过；直到音符尾部也过线才完全不可见。判定/特效仍按中心过线触发。

## 时间与音频

- **音频时钟是唯一真相**。`api.timePosition`（经本地预测）驱动判定；`ScrollSmoother` 只影响画面绘制位置。不要把平滑后的位置用于命中判定。
- **默认 `spacing: 'beat'` 是 tick 线性**：4 分音符 = 4 个 16 分音符；`pxPerBeat` 上限 720、`pxPerSecond` 上限 2400，均按 `geometry.unit` 随分辨率缩放。不要改回 alphaTab 的制谱间距。
- **平滑**：`smoothingTau = 0.02 + 0.34 s²`，`lookahead = tau * factor`，参数与本机 `dynamic-guitar-tab`（Duck Score Motion）横向镜头一致；改任一个都要同步文档和测试（`tests/smoothing.test.ts` 锁住了曲线）。
- **导出片头与片尾**：预告阶段（`clock < 0`）必须用**负时间外推谱面**（`tickAtTimeUnclamped(laneTime)`），片尾阶段（`clock > audioSpanMs`）继续按 `scoreTime + overrunMs` 推进，不要把 `scoreTime` 夹死在 0 或曲末（`tests/fixes.test.ts` 已锁定 `computeExportFrameTime` 行为）。
- **导出音频时间轴**：内置伴奏是真实录音，只能按 `MidiFileGenerator.generateSyncPoints()` 算出区间后**原生速率整体截取**，视频时间轴用反函数 `scoreAtClock()` 从音频位置求谱面时间；不要重采样把伴奏拉伸到谱面 tempo。`mapScoreToAudio` / `mapAudioToScore` 的片尾外推斜率必须一致。

## 播放与多轨

- **多轨**：预览用 `changeTrackSolo` 只播选中轨；合成导出必须给其他轨 `trackVolume: 0`，否则导出会混入所有乐器。

## 透视与背景

- **透视视图（Canvas 2D）**：`drawLaneFrame` 先把背景画在目标画布，再把轨道层（弦线/音符/判定线/特效，以及弦名图例、READY 倒计时和连击数）画进缓存透明层，用 `drawPerspective()` 按条带平铺做投影变形，最后叠加平面 HUD（标题/信息/进度条/水印）；预览与导出共用这条路径。**近端比例恒为 1、只收窄远端，并按近端归一化后居中**；条带必须无重叠平铺；标题/信息/进度条/水印必须保持平面。
- **纯黑叠加模式**：`backgroundMode: 'black'` 时背景必须正好是 `#000`，不画渐变/暗角；Canvas 2D 通过 `drawFrameEdgeFade()` 在非 HUD 图层之后把四边淡到 0（至少 32px）并补 2px 实心黑边；HUD 用 7.5% 内边距、进度条内缩，弦名图例让出淡出带。
- **透明通道模式**：`backgroundMode: 'transparent'` 时渲染真 RGBA 透明背景，不做纯黑边缘淡出；WebGL2 渲染器每帧必须清空 `composer.readBuffer` 与 `composer.writeBuffer` 防止残影，并在 `CinematicFinishShader` 中把辉光亮度合成为平滑 Alpha；导出容器选择 `png-tar` 时通过无依赖 `packTarArchive()` 输出无损 RGBA PNG 序列。

## 界面与存储

- **HUD 默认全关**：`DEFAULT_APPEARANCE` 中 `showTitle`、`showArtist`、`showMeta`、`showProgress`、`showWatermark`、`combo` 均为 `false`，且 `APPEARANCE_PRESETS` 中任何预设都不得重新打开 HUD（`tests/fixes.test.ts` 已断言）。
- **根容器不可滚动**：`.tf-app` 用 `position:fixed` + `overflow:clip`。`overflow:hidden` 仍会被浏览器在控件获得焦点时程序化滚动（`scrollTop` 变大且没有滚动条可恢复），切换设置会整页下坠。唯一允许滚动的是 `.tf-sidebar-scroll`。
- **数字输入框草稿态**：自定义分辨率等 `NumberInput` 在聚焦输入期间保持本地字符串草稿态，仅在合法提交/失焦时 clamp 到 `[min, max]`，避免键入第一位数字时被立刻强行改写成下限值（如 `320`）。
- **localStorage key**：`tabfall.settings.v1`（项目设置）；纯界面偏好（`scoreCardCollapsed`、`sidebarCollapsed`）走 `tabfall.ui.v1`，不要混进 `ProjectSettings`——它不该触发引擎重绘或进导出流程。新增字段须在 `DEFAULT_APPEARANCE` / `storage.ts` 提供默认值与向后兼容迁移；背景图不落盘。
- **alphaTab 署名**：水印开启时默认显示 `TABFALL · alphaTab`；保留 `vendor/` 下 alphaTab、Bravura、Sonivox 许可文件与 README 署名。

## 资源

- `vendor/alphaTab.worker.js` 是 classic worker，`api.exportAudio` 依赖它；不要替换成 ESM 入口。
- `vendor/soundfont/sonivox.sf2`、`vendor/font/` 构建时复制到 `dist/assets/`。
- 测试夹具 `samples/tabfall-*.gp` 是原创 AlphaTex 导出的 GP7；不要加入受版权保护的歌曲文件。
