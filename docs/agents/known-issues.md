# 已知限制与问题追踪

记录已修复项（避免重复踩坑）与当前仍在的限制：

## 已修复 / 已验证

- （已修复 2026-11-20）每帧全量扫描：Canvas 2D 可见扫描改二分窗口、`planMergedGroups` 按输入缓存、链接窗口化、合并组端点裁切。
- （已修复 2026-12-13）透视时弦名图例变形：`drawStringLegend` 移入 `drawLaneScene`，透视模式下对齐弦线，纯黑模式留出淡出安全边距。
- （已修复 2026-12-13）离线合成超时与取消：`synthesizeScoreAudio` 接入超时保护与取消轮询。
- （已修复 2026-12-13）音色库缺失告警：`soundfont` fetch 失败透传 `warning` 到导出结果。
- （已修复 2026-12-14）Phigros 跨分辨率缩放、滚动速度上限提高（`2400 px/s` / `720 px/拍`）、自定义分辨率输入框草稿态防误强制回弹。
- （已验证 2026-12-15）MP4 + Opus 回退与 GP8 真人伴奏同步：已在 Linux Google Chrome 159 上对真实 GP8 曲谱（`如果爱.gp`，14 个 `syncPoints` + 内置 WAV 伴奏）完成 1080p60 WebGL2 + WebCodecs 端到端导出与 `ffprobe` 校验。

## 当前仍存在的限制

- **WebGL2 与 Canvas 2D 功能差异**：`弦名/弦号`（`showStringLabels`/`showStringNumbers`）、`技巧角标`（`showTechniqueTags`）、`近距离合并形状`（`mergeNearShapes`）、`远距离虚线样式`（`connectionStyle: 'dashed'`）目前仅在 Canvas 2D 生效，WebGL2 暂未接入。
- **老旧移动端 GPU 的 HDR 半浮点纹理**：`WebGLLaneRenderer` 的 `WebGLRenderTarget` 当前直接使用 `THREE.HalfFloatType`，主流桌面/移动浏览器均支持；若极少数老旧安卓机缺少 `EXT_color_buffer_half_float`，辉光可能异常（需要时可增加扩展检测自动回退 `UnsignedByteType`）。
- **透明 PNG 序列（`.tar`）内存上限**：逐帧 PNG 字节在浏览器内存里汇总打包，长曲目（>1–2 分钟）高分辨率导出可能占用较多内存；长视频建议用 MP4/WebM 或纯黑底叠加，短片段或 32:9 横幅适用透明 PNG 序列。
- **Linux 浏览器缺 AAC 编码器**：Linux 下 Firefox 与 Chrome 的 WebCodecs 通常仅支持 Opus 音频编码，导出 MP4 时会自动回退为 H.264 + Opus 并在结果页提示（Windows / macOS 可原生导出 H.264 + AAC）。
- **仓库夹具缺自带伴奏的原创 GP8**：同步点逻辑已在真实 GP8 文件上人工端到端验证，但 `samples/` 目录内尚未制作带版权安全音频伴奏的自动化测试夹具。
- **自动化 E2E 覆盖范围**：`npm run test:firefox` 覆盖页面加载、渲染、播放、连击与快捷键；多轨/透视/纯黑/透明导出与取消路径仍依赖改动时人工抽检。
