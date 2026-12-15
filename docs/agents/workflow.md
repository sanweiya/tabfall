# 命令与验证

## 常用命令（bash）

```bash
npm ci               # 首次或依赖变动后
npm start            # build + serve → http://127.0.0.1:4175/
npm run build        # 只构建到 dist/
npm run typecheck    # tsc --noEmit
npm test             # node:test，32 项，约 0.85 s
npm run serve        # 只起服务，不重新构建
npm run cert         # 生成自签名证书，开启 4176 HTTPS
npm run test:firefox # geckodriver + 本机 Firefox 冒烟测试（需先起服务）
```

2026-12-15 实测：typecheck 通过，32/32 测试通过（~0.85 s），build ~395 ms → `dist/app.js` 2.3 MB（含 Three.js 与 alphaTab）。

- 串联用 `&&`（遇错即停），不用 `;`。
- 端口是 **4175 / 4176**，不是 4173（4173 被 `dynamic-guitar-tab` 占用，详见 [environment.md](environment.md)）。
- 构建产物 `dist/` 被 `.gitignore` 忽略，随时可重建。

## 浏览器验证：geckodriver + 本机 Firefox（默认）

`tests/firefox-e2e.mjs` 直接用 W3C WebDriver 驱动系统 Firefox（不依赖 Playwright）。若升级 Firefox 后 geckodriver 不匹配，按 [environment.md](environment.md#geckodriver版本维护已授权自行更新) 自行更新：

```bash
npm run build
npm run serve                    # 终端 1，默认 4175
npm run test:firefox             # 终端 2
```

脚本会检查：载入内置示例 → 校验画布尺寸与非空绘制 → 播放并等待 `clock > 900 && combo > 2` → 验证暂停状态下的 `→` / `Home` 快捷键 → 无运行期 JS 报错 → 截图到 `tests/artifacts/firefox.png`（整页）和 `tests/artifacts/firefox-canvas.png`（`.tf-canvas` 原图）。

可用环境变量：

```bash
TABFALL_URL=http://127.0.0.1:4175/
FIREFOX_BIN=/opt/firefox/firefox
GECKODRIVER=geckodriver
GECKODRIVER_PORT=4444
HEADLESS=0                       # 开可见窗口，需要 DISPLAY
```

要点：

- headless 下没有用户手势，音频会被自动播放策略拦截导致 alphaTab 时钟停在 0。脚本已在 `moz:firefoxOptions.prefs` 中设好 `media.autoplay.default=0`、`media.autoplay.blocking_policy=0`、`media.autoplay.block-webaudio=false`。
- `execute/sync` 的函数体里不能直接写 `await`，需返回 Promise。

## 浏览器验证：系统 Google Chrome + Playwright（WebGL2 / 导出验证）

本机已装 `/usr/bin/google-chrome`，验证 WebGL2 硬件渲染（Vulkan）或 Playwright 自动化导出时，可直接复用系统 Chrome（不要跑 `npx playwright install`）：

```bash
CHROMIUM_PATH=/usr/bin/google-chrome TABFALL_URL=http://127.0.0.1:4175/ node tests/e2e.mjs
```

如需验证真实导出成片，可用系统 `ffmpeg` / `ffprobe` 检查：

```bash
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,r_frame_rate:format=duration -of default=nw=1 out.mp4
ffmpeg -hide_banner -i out.mp4 -af volumedetect -f null -   # mean_volume 不应是 -inf
```

## 用 WebDriver 做人工抽查

- **上传曲谱**：`input[type=file]` 是隐藏的，发文件前先显形并发送绝对路径（见 `tests/firefox-e2e.mjs` 写法）。
- **改设置再刷新**：`tabfall.settings.v1` 结构为 `{ layout, appearance, video }`；`layout.orientation` 为 `'vertical' | 'horizontal'`，`appearance.renderEngine` 为 `'canvas2d' | 'webgl'`，`appearance.backgroundMode` 为 `'gradient' | 'black' | 'transparent'`，`video.container` 为 `'mp4' | 'webm' | 'png-tar'`。写 `localStorage` 后刷新页面生效，或直接通过 `window.__tabfall.engine.setSettings(...)` 实时应用。
- **小分辨率导出抽查**：480×270 / 30 fps 几秒至几十秒可跑完，验证 `.tf-export-done` 正常出现且无 `.tf-warning.is-error`。

## 渲染性能基准

`npx tsx tests/bench-lane.ts`（不进 `npm test`）用 6000 音符合成大谱量化 Canvas 2D 每帧扫描成本（二分可见窗口 + 缓存 `planMergedGroups` + 链接窗口化）。

改渲染算法做逐像素 A/B 时，可用 `window.__tabfall.engine.seek(t)` 清特效、重置平滑器并立即绘制定帧，对前后版本取 `getImageData` 哈希比对。

## 改动后自查

1. `npm run typecheck && npm test && npm run build` 全部通过。
2. 起服务（4175）后 `npm run test:firefox`，检查 `tests/artifacts/firefox-canvas.png`：数字正向、判定线裁切、特效落点正确。
3. 若改动涉及 WebGL2 渲染器（`core/render/webgl.ts`）或预设：切到 `电影黑金 · 3D` 与 `透明叠层 · 素材`、分别抽查竖版与横版传统画面，确认数字清晰、无刺眼爆闪、透明模式无黑底残影。
4. 若改动涉及导出管线（`core/export-video.ts`）：分别抽验 MP4 / WebM 与 `png-tar` 透明序列导出，确认无报错且音画同步。
5. 不要提交 `dist/`、`.browser/`、`tests/artifacts/`、测试导出的 `.webm/.mp4/.tar`（`.gitignore` 已覆盖）。

## 部署

推送到 `main` 即由 `.github/workflows/pages.yml` 构建并发布到 <https://sanweiya.github.io/tabfall/>；工作流会自动运行 `typecheck` / `test` / `build`。**推送即发布**，未经用户明确许可不得 `git push`。
