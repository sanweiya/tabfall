# TABFALL — 维护说明

音游风格六线谱视频工坊：载入 Guitar Pro / MusicXML 谱面，支持竖版下落与横版传统方向、Canvas 2D 与 Three.js WebGL2 HDR 双引擎渲染，离线导出带音轨的 MP4 / WebM 或无损 RGBA PNG 序列（`.tar`）。
TypeScript + React + Three.js + alphaTab 1.9 + WebCodecs（Mediabunny 封装），构建用 esbuild。

细节都在 `docs/agents/`，按需打开；不要把内容抄回本文件：

| 文档 | 里面有什么 |
|---|---|
| [invariants.md](docs/agents/invariants.md) | 全部不变式（双引擎渲染 / 时间与音频 / 多轨 / 透视与透明背景 / 存储），改代码前读对应条目 |
| [environment.md](docs/agents/environment.md) | 本机环境：Node、Firefox/geckodriver（含自行更新授权）、Chrome、ffmpeg、端口坑（4173 被占）、参考项目 |
| [workflow.md](docs/agents/workflow.md) | 命令、浏览器验证配方、改动后自查、部署 |
| [known-issues.md](docs/agents/known-issues.md) | 已知限制与还没修的坑 |
| [baku-blender-archive.md](docs/baku-blender-archive.md) | 已封存的 Baku / Blender 3D 离线渲染路径实验归档与避坑记录 |

## 红线（细则见 invariants.md）

- **预览与导出共用同一套渲染器**：Canvas 2D 共用 `core/render/lane.ts` 的 `drawLaneFrame`，WebGL2 共用 `core/render/webgl.ts` 的 `WebGLLaneRenderer.renderFrame`（严格由 `clockMs`/`visualTick` 确定性驱动，缺 WebGL2 时静默回退 Canvas 2D）；视觉改动必须同时覆盖预览与导出。
- **音频时钟是唯一真相**：`api.timePosition` 驱动判定，`ScrollSmoother` 只影响绘制位置。
- 默认 `spacing: 'beat'` 是 tick 线性（4 分音符 = 4 个 16 分音符），不要改回 alphaTab 制谱间距。
- 横版传统模式下 alphaTab `string === 6`（高音 E）在最上方，`string === 1`（低音 E）在最下方，音符从右向左过线，数字保持正向。
- 多轨：预览 `changeTrackSolo`，合成导出必须给其他轨 `trackVolume: 0`。
- 片头（`clock < 0`）用 `tickAtTimeUnclamped` 负时间外推，**不要**把 scoreTime 夹到 0。
- 内置伴奏只按同步点**原生速率截取**，视频时间用反函数 `scoreAtClock()`，不要重采样拉伸 tempo。
- **HUD 默认全关**（`showTitle`/`showArtist`/`showMeta`/`showProgress`/`showWatermark`/`combo` 均为 `false`），任何主题预设不得主动开启 HUD；不重新引入已移除的「舞台光效」与「轨道底板」。
- 纯黑模式：`#000` 背景 + `drawFrameEdgeFade()` 让四边恰好为 0；透明通道模式：真 RGBA 输出（WebGL2 须清空 `readBuffer`/`writeBuffer` 并合成辉光 Alpha）。
- Canvas 2D 判定线是遮罩：过线后继续绘制并用判定线裁切，判定仍按中心过线触发。
- 两个 localStorage 键分开：`tabfall.settings.v1`（项目设置）与 `tabfall.ui.v1`（纯界面偏好，不进导出）。
- 根容器不可滚动：`.tf-app` 用 `position: fixed` + `overflow: clip`，唯一可滚的是 `.tf-sidebar-scroll`。

## 命令

```bash
npm ci
npm start            # build + serve → http://127.0.0.1:4175/
npm run typecheck && npm test && npm run build
npm run test:firefox # geckodriver + 本机 Firefox 冒烟（需先起服务）
```

`npm test` 当前 32 项、约 0.85 s。浏览器冒烟、截图与导出自查见 [workflow.md](docs/agents/workflow.md)；日常冒烟默认走 Firefox，验证 WebGL2 / Chrome WebCodecs 时可用本机 `/usr/bin/google-chrome`。

## 提交前

1. `npm run typecheck && npm test && npm run build` 全绿。
2. 动过渲染 / 时间轴 / 导出：按 [workflow.md](docs/agents/workflow.md) 的自查清单手验一遍。
3. 不提交 `dist/`、`tests/artifacts/`、测试导出的 `*.webm /*.mp4`（`.gitignore` 已覆盖）。
4. 未经用户明确授权不得 `git push`（push 到 `main` 即触发 GitHub Pages 自动部署）。
