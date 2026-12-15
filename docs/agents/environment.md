# 本机环境

2026-12-15 在本机（LMDE 7 / Linux）实测更新；换机器或升级工具链后请重新核对。
本项目最初从 Windows 机器整目录拷来，下面关于换行与 `node_modules` 的注意事项依然适用。

- **仓库位置**：`/home/cx/文档/Code/guitar-rhythm-game/tabfall`。路径含中文（`文档`），对本机 Node / npm / bash / geckodriver / Chrome 都没问题；报错栈里把中文转成 `%E6%96%87%E6%A1%A3` 属正常现象，不要为此挪目录或改 `TMPDIR`。
- **Shell**：bash 5.2（`/bin/bash`），不是 PowerShell。命令用 `&&` 串联、`VAR=value cmd` 传环境变量、`ss -ltnp` 查端口。
- **系统**：LMDE 7 (gigi)，x86_64，AMD Radeon 集显（RADV Renoir Vulkan），时区 Asia/Shanghai，`LANG=zh_CN.UTF-8`。
- **运行时**：Node v26.13.1 / npm 11.20.0（`engines` 只要求 >=18）。
  - npm 11 提示 `esbuild` 的 postinstall 未获批准（`npm warn install-scripts`）可忽略：esbuild 通过可选依赖 `@esbuild/linux-x64` 取二进制，构建正常。若遇到 `You installed esbuild for another platform`，说明 `node_modules` 从异平台拷来，执行 `rm -rf node_modules && npm ci` 即可。
- **浏览器**：
  - **Firefox 162.0** —— 真实二进制 `/opt/firefox/firefox`（`/usr/bin/firefox` 转调它）。搭配 **geckodriver 0.37.1**（`~/.local/bin/geckodriver`，已在 PATH），作为日常默认冒烟通道（`npm run test:firefox`）。升级 Firefox 后若版本不匹配，按下方「geckodriver 版本维护」自行更新，不用先问。
  - **Google Chrome 159.0.8154.58** —— `/usr/bin/google-chrome`，已实测通过 Playwright + `--use-gl=angle --use-angle=vulkan --enable-features=Vulkan` 跑通硬件 WebGL2 HDR 渲染与 1080p60 WebCodecs 离线导出（~31s 导出 26.7s 成片）。不要额外跑 `npx playwright install` 下载冗余浏览器，直接指定 `executablePath: '/usr/bin/google-chrome'` 或 `CHROMIUM_PATH=/usr/bin/google-chrome` 即可。
- **ffmpeg / ffprobe**：已安装 **FFmpeg 7.1.6**（Debian 包），可用于校验导出视频流信息、音轨音量以及把 Linux 浏览器导出的 MP4+Opus 无损转 AAC（`ffmpeg -i in.mp4 -c:v copy -c:a aac -b:a 256k out.mp4`）。日常使用 TABFALL 网页本身**不依赖** ffmpeg。
- **openssl**：`/usr/bin/openssl` 可用，`npm run cert` 已生成自签证书（`certs/dev-cert.pem` / `dev-key.pem`，已被 gitignore），所以 `npm start` / `npm run serve` 会同时开 `http://127.0.0.1:4175/` 和 `https://127.0.0.1:4176/`（含本机 LAN IP；IP 变了重跑 `npm run cert`）。localhost 本身就是安全上下文，导出不一定需要 HTTPS；局域网远程设备才需要。
- **换行**：工作区已统一 LF；本机 `core.autocrlf` 未设置（Linux 默认 false），保持现状不要设成 `true`。

## 端口：4173 已被别的项目占用

本机 `127.0.0.1:4173` 常驻同级项目 `/home/cx/文档/Code/dynamic-guitar-tab`（Duck Score Motion），所以**本项目默认用 4175（HTTP）/ 4176（HTTPS）**，`scripts/serve.mjs` 默认值已改好，不要改回 4173。

起服务前先确认端口归属：

```bash
ss -ltnp | grep -E ':(4175|4176)\b'
```

若 4175 被占，临时换端口：

```bash
PORT=4178 TLS_PORT=4179 node scripts/serve.mjs
```

## 浏览器验证通道

| 通道 | 命令 | 本机状态 |
|---|---|---|
| Firefox + geckodriver（默认） | `npm run test:firefox`（需先起服务） | 已跑通：Firefox 162 + geckodriver 0.37.1，截图落在 `tests/artifacts/firefox*.png` |
| Playwright + 系统 Chrome | `CHROMIUM_PATH=/usr/bin/google-chrome TABFALL_URL=http://127.0.0.1:4175/ node tests/e2e.mjs` | 可用：`/usr/bin/google-chrome`（159），支持 Vulkan WebGL2 与 WebCodecs |

Linux 上 Firefox 与 Chrome 的 WebCodecs 实测：视频编码（H.264 / VP9 / VP8）和 Opus 音频编码均可用，但两者在 Linux 下通常均缺专利授权的 AAC（`mp4a.40.2`），导出 MP4 时会自动回退 Opus 并在结果页给出提示；WebM 原生完全正常。

## geckodriver：版本维护（已授权自行更新）

- **位置**：`~/.local/bin/geckodriver`，解压出来的独立 ELF，已在 PATH（不走 apt，`firefox-geckodriver` 包只含文档）。
- **授权**：用户明确交代——**以后出现版本不匹配时自行更新 geckodriver，不必再问**。其它系统包照旧走正常流程。
- **判断**：`npm run test:firefox` 建会话即失败（`Unable to find a matching set of capabilities`、`SessionNotCreatedException`、marionette 握手超时等）。先核对版本：

  ```bash
  geckodriver --version | head -1
  /opt/firefox/firefox --version
  ```

- **更新**（GitHub 走 7890 代理）：

  ```bash
  cp ~/.local/bin/geckodriver ~/.local/bin/geckodriver.bak
  TAG=$(curl --proxy http://127.0.0.1:7890 -sL https://api.github.com/repos/mozilla/geckodriver/releases/latest \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])')
  curl --proxy http://127.0.0.1:7890 -fL -o /tmp/geckodriver.tar.gz \
    "https://github.com/mozilla/geckodriver/releases/download/$TAG/geckodriver-${TAG}-linux64.tar.gz"
  tar -xzf /tmp/geckodriver.tar.gz -C /tmp geckodriver
  install -m 755 /tmp/geckodriver ~/.local/bin/geckodriver
  geckodriver --version
  ```

- **更新后必做**：`npm run build && npm run serve`（4175）→ 另一个终端 `npm run test:firefox`，确认输出 `firefox e2e ok`，并检查 `tests/artifacts/firefox-canvas.png`。

## 参考项目与封存目录

- `dynamic-guitar-tab`（同级目录，4173 端口）：平滑参数与镜头公式来源，**只读**参考，不要修改。
- `../baku-studio/`：已封存的 Baku / Blender 5.3 离线 3D 渲染实验目录，详情见 [../baku-blender-archive.md](../baku-blender-archive.md)。
