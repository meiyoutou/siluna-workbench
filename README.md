# 月帛 / Siluna

月帛 (Siluna) 是一款面向设计素材与图像生成的**全平台视觉创作与生图画布工作台**（支持 **Windows / macOS Universal / Android 手机 & 平板 / iOS & iPadOS / Web PWA**）：在无限画布上管理参考图、生成结果与历史任务，用底部输入台选择本次参考图、调用内置技能或通过外部 AI 一键唤醒提交生成。

![月帛 · 无限画布与底部输入台](docs/preview/siluna-workbench-v1.0.0.png)

**下载最新版（`v1.9.4` 六端全平台安装包）**：<https://github.com/meiyoutou/siluna-workbench/releases/latest>

| 平台 | Release 产物名称 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `Siluna-v1.9.4-Windows-x64-setup.exe` | NSIS 安装程序（支持覆盖升级与 Tauri 自动更新） |
| **macOS (Universal)** | `Siluna-v1.9.4-macOS-Universal.dmg` / `.app.zip` | Apple Silicon + Intel 通用包 |
| **Android (ARM64)** | `Siluna-v1.9.4-Android-arm64.apk` | 手机 & 平板通用签名安装包（含原生桌面图标动态切换与输入法避让桥接） |
| **iOS / iPadOS** | `Siluna-v1.9.4-iOS-iPadOS-Universal.ipa` | 需通过 AltStore / Sideloadly / 巨魔自签安装 |
| **Web PWA** | `Siluna-v1.9.4-Web-PWA.zip` | 静态部署包，支持同源代理与离线缓存 |

> Windows 安装包未做 Authenticode 商业代码签名，首次安装可能提示 SmartScreen；选择「更多信息 → 仍要运行」即可。
>
> `v1.9.4` 已完成跨端六平台构建、壁纸跨页同步、Android 原生桌面图标动态切换、透明底 PNG 画布直显与智能白边抠图、10 处胶囊快捷气泡、局部放大镜及外部 AI 唤醒全链路收口。升级前建议先备份数据。

## 功能

- **无限画布与透底直显**：图片素材与生成结果均为画布节点，支持拖动、缩放、框选、右键设为参考图；生成透明底 PNG 时支持**画布透底直显 / 棋盘格 / 深色衬底**切换，并对非原生透底模型提供本地边缘纯白底/绿幕智能抠除。
- **参考图选择器与防误触**：输入台负责本次生成所用素材；移动端支持多参考图横向顺滑滚动与防误触手势，支持一键将当前画布图片全部设为参考图，以及提交后保留/一键清空。
- **多图独立并发生成**：支持多模型与多渠道切换、尺寸（默认 `auto` 自适应及 `**K *:*` 比例规格）/质量/数量/格式、遮罩、批量提示词与「**N 张独立任务 / 变体并发拆单**」（告别单张四宫格拼图，每张独立生成、独立计费追踪与流光进度反馈）。
- **胶囊快捷弹出气泡**：
  - 模型胶囊（快捷切换渠道与模型搜索）、格式胶囊（PNG / JPEG / WebP 直选）、透明底衬底胶囊（透明 / 棋盘格 / 纯黑切换）；
  - 顶栏余额胶囊（今日生图张数、累计消耗与最近流水速览）、移动端顶栏项目胶囊（切换/新建画布项目）、画布节点底部参数胶囊（完整参数详情、一键复用参数或重跑）。
- **详情预览局部放大镜与对比**：图片详情弹窗支持「指哪放哪」局部高倍放大镜、原图/结果滑动对比，以及移动端重复下载智能检测提醒。
- **个性化壁纸与外观自定义**：
  - 壁纸画廊支持无限上传多张背景图、长按批量选择删除、「**同步背景到其他界面**」开关、顶底栏毛玻璃全透模式与文字明暗对比度自适应；
  - 应用图标支持内置 12 套主题图标与自定义图标上传，应用内顶栏与主页实时同步；**Android 端支持通过原生 `<activity-alias>` 动态切换系统桌面启动器图标并一键退出刷新**。
- **技能与配方 + 内置 27 条精选技能库**：三栏技能库支持分类、收藏、置顶、参数槽与负向提示词；内置电商、平面、精修、空间、UI、风格等 27 条专业技能（预编译单文件 `BUNDLE.json` 零瀑布秒开），支持外部 AI 提示词一键复制生成结构化技能并自动解析导入。
- **外部 AI 唤醒桥接（`siluna-wakeup`）**：支持从 ChatGPT / Claude / DeepSeek / 豆包 / Kimi / 元宝等外部 AI 通过 DeepLink、HTTPS 中转页（四通道防内置 WebView `ERR_UNKNOWN_URL_SCHEME` 白屏）或剪贴板口令自动唤醒客户端并填入超长提示词。
- **历史、收藏与账单统计**：任务卡片、九宫格历史、收藏夹、双列并排账单统计卡片与固定高度滚动流水明细。
- **MCP 本机服务**：默认关闭；开启写入后，获授权的 AI 可直接生图并读取结果。
- **备份恢复与跨端更新**：ZIP v5 覆盖任务、Agent 对话、收藏夹、技能、保存的工作流和结果图；内置多镜像加速通道自动检查 GitHub Releases 更新。

## 配套 Skill 套件（`skills/` 与 `public/skill-kit/`）

仓库内置完整的研发门禁、技能工程与业务生图 Skill 体系（详见 [`skills/README.md`](skills/README.md)）：

1. **研发、测试与跨端门禁 Skill（`skills/`，共 6 套，可直接安装至 `~/.copilot/skills` / `~/.claude/skills` / `~/.codex/skills`）**：
   - `cross-platform-parity-gate`：「一端测试、六端保底」跨端质量门禁，含静态跨端雷区扫描器 `audit_cross_platform.py`（拦截 `XP01~XP15`）、单屏 6 端实时镜像同屏预览台 `device-preview.html`、Playwright 6 端双内核仿真测试 `e2e/device-matrix.e2e.ts`。
   - `siluna-wakeup`：外部 AI 唤醒客户端工作台的协议规范、WebView 四通道中转页与剪贴板自动识别模块。
   - `skill-auditor` / `skill-tester` / `skill-execution-optimizer`：技能架构评审、边界/对抗测试与 `BUNDLE.json` 单次请求合并索引优化器。
   - `gpt-image-playground`：本地 CLI、Custom Provider 与配置参考规范。
2. **客户端内置业务生图技能包（`public/skill-kit/`，共 27 套）**：
   - 覆盖 `commerce.*`、`graphic.*`、`retouch.*`、`space.*`、`style.*`、`people.*`、`product.*`、`motion.*`、`ui.*` 九大类，由 `npm run sync:skills` 自动打包为 `public/skill-kit/BUNDLE.json`。

## 安装

1. 从 [Releases 最新版](https://github.com/meiyoutou/siluna-workbench/releases/latest) 下载对应平台安装包（Windows 下载 `Siluna-v1.9.4-Windows-x64-setup.exe`，Android 下载 `Siluna-v1.9.4-Android-arm64.apk`，macOS 下载 `.dmg`）。
2. Windows 直接运行安装程序安装到当前用户目录；首次启动需系统已安装 Microsoft Edge WebView2 Runtime（Windows 10/11 通常已自带）。
3. Android 端直接安装 APK 即可使用；覆盖升级保留本地画布、历史记录与渠道配置。

升级时直接运行新版本安装包覆盖安装。Windows 卸载默认保留应用数据；勾选“删除应用数据”复选框才会删除数据目录。

## 首次配置

打开“应用 → 偏好设置 → API”，填写自己的 OpenAI 兼容接口：

- `Base URL`：例如 `https://api.openai.com/v1` 或兼容服务地址。
- `API Key`：只保存在本机，使用 Windows DPAPI 加密，不写入导出备份。
- 模型：填写服务商支持的图像模型名称；**多个模型用英文逗号分隔**，即可在输入台的「模型」下拉里切换。下拉底部的「管理模型列表…」可直接回到这里修改。

## MCP（本机）

MCP 默认关闭。在「设置 → 通用 → AI 工具集成」开启后，同一台电脑上的 AI 客户端可选一种连接方式：

- **Windows / macOS 安装版、stdio 客户端**：启用 MCP 服务后，点「复制本机启动 JSON」，不需要另开启动开关。`app.launch` 或首次调用业务工具才打开月帛并等待就绪，已运行则复用；仅枚举工具不会启动它。macOS 先把 `.app` 放进「应用程序」，移动后需重新复制配置。
- **仅支持 HTTP 的本机客户端**：复制 HTTP JSON。服务只绑定 `127.0.0.1`，需要 Bearer token，月帛退出后不可用。

独立的 GUI 二进制 `--mcp-stdio` 入口仍只读现有数据、不启动应用。移动端和网页不提供本机服务，不支持跨设备调用。

- 只读或不持久化的工具还包括 `skill.optimize` 和 `workflow.presets`；它们需要月帛运行。
- 写入工具默认关闭。开启后可用 `task.create` 提交生图（可能产生费用）、`canvas.create` 新建画布、`workflow.create` 保存工作流预设（不执行）。`image.attach` 单独修改输入台参考图时仍需确认。
- `task.create` 默认等待最多 20 秒的生图结果，返回任务编号及已生成的 MCP 图片内容。若仍在运行，用同一编号调用 `task.get`（`includeImages: true`），不要重复提交；两种调用均可用 `waitSeconds`（0–25）控制等待，0 表示不等待生成完成。客户端需支持 MCP 图片内容才能直接看图。
- `canvas.list` 只返回画布摘要与图片节点数量/ID，不返回本机路径。
- 停用 MCP 服务同时停止 HTTP 与本机启动器访问。不要把端口或 token 暴露到公网；token 泄露后请立即在设置页轮换。

客户端配置示例：

```json
{
  "mcpServers": {
    "siluna-workbench": {
      "url": "http://127.0.0.1:7331/mcp",
      "headers": {
        "Authorization": "Bearer <在设置页生成的 token>"
      }
    }
  }
}
```

## 数据目录与备份

默认数据目录在安装目录下的 `data/`，可在“偏好设置 → 数据管理”查看和更改。升级、重装或回滚前建议先导出备份。

- 数据库、图片、缩略图与索引都在数据目录中。
- API Key 使用 Windows DPAPI 加密且不进入 ZIP 备份；换用户或换机器后无法直接解密，只能重新填写。
- “导出数据”生成的 ZIP 可恢复配置、任务、画布、图片、Agent 对话、收藏夹、技能与保存的工作流；备份不会包含 API Key、MCP token、签名私钥或本机路径。
- 删除任务、画布或项目前会尝试写入删除快照，快照同样包含技能。
- **技能删除后不可撤销**，删除前建议先导出一次 ZIP 备份。

## 自动更新

- 更新源：<https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json>
- 左下角显示当前版本，点击可检查更新；启动后也会延迟检查一次。
- 发现新版本会先询问，确认后才下载；下载完成并通过 Tauri updater 签名校验后，才提供“立即重启安装”。
- 网络失败、无新版本、下载失败都会在面板中显示状态。
- 更新清单 `latest.json`、安装包与 `.sig` 都由同一个 GitHub Release 提供；验签公钥内置在客户端，**签名私钥不随仓库分发**。
- GitHub 会把 Release 资产名中的空格转成点，因此资产名为 `Siluna_<版本>_x64-setup.exe`；`npm run updater:manifest` 已按该规则生成下载地址。文件名变化不影响安装。

维护者发版时需同步两处地址：`src/lib/appUpdate.ts` 的 `UPDATE_ENDPOINT` 与 `src-tauri/tauri.conf.json` 的 `plugins.updater.endpoints`。

生成更新签名密钥（私钥不要提交）：

```powershell
npx tauri signer generate -w "$env:TEMP\siluna-updater.key"
```

把生成的 `.pub` 内容写入 `tauri.conf.json` 的 `plugins.updater.pubkey`。构建更新包时设置：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:TEMP\siluna-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<私钥密码>"
npm run tauri:build
```

`bundle.createUpdaterArtifacts` 已开启，构建会生成安装包与 `.sig`。将安装包、`.sig` 和 `latest.json` 一起上传到 GitHub Release。构建后可用 `npm run updater:manifest` 生成 `latest.json`（输出到 `src-tauri/target/release/latest.json`）。

## 构建与跨端门禁

要求：Node.js 20+、Rust stable、Windows 10/11（WebView2）或对应目标平台工具链（Android SDK/NDK、Xcode）。

```powershell
npm install
npm run sync:skills
npm run build
npm test
npm run test:interaction
npm run audit:cross-platform
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build
```

- `npm run sync:skills`：将 `public/skill-kit/` 下的技能预编译为单文件 `BUNDLE.json`，并同步外部 AI 唤醒技能。更新清单 `public/latest.json` 在安装包就绪后单独更新。
- `npm run audit:cross-platform`：运行 `XP01~XP15` 静态跨端雷区扫描（视口截断、软键盘遮挡、安全区、更新版本比较等）。
- `npm run test:devices`：运行 Playwright 6 端双内核（WebKit + Chromium）仿真门禁。
- `npm run test:interaction`：在 jsdom 中按真实浏览器的 `pointerdown → mousedown → click` 顺序校验胶囊菜单、透明底衬底切换与默认视图。

仓库根目录的 `.npmrc` 固定了 `legacy-peer-deps=true`，用于绕开 npm 10.9.x 在解析部分可选 peer 时的已知缺陷，`npm install` / `npm ci` 行为一致。

`npm run tauri:build` 桌面产物在 `src-tauri/target/release/bundle/`，Android 产物可通过 `npm run tauri:android:build` 构建。第三方许可清单由 `npm run notices` 生成（需 cargo-about 0.9.2），结果提交在 `src/assets/third-party-notices.txt`。

内置界面字体为 **Noto Sans SC Subset**（SIL OFL 1.1 的子集衍生版，约 1 MiB）与 **Maple Mono NF CN Subset**（OFL 1.1）；许可全文见应用内“设置 → 关于 → 第三方许可”与 `src/assets/third-party-notices.txt`。

## 已知限制

- 已提供 Windows x64、macOS Universal、Android ARM64、iOS/iPadOS IPA 与 Web PWA 六端构建产物；iOS IPA 未附带企业签名证书，需使用 AltStore / Sideloadly / 巨魔自签安装。
- Windows 安装包没有 Authenticode 商业代码签名，首次安装可能出现 SmartScreen 提示。
- 自动更新依赖 GitHub Releases（内置多条加速代理回退）；完全离线环境需手动下载安装包覆盖安装。
- `npm audit` 仍有 **7 条 low**，全部来自 KaTeX 原型污染公告 [GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7)（影响 `katex < 0.18.2`）及其在 `@streamdown/math`、`mermaid` 渲染链上的传递告警；上游尚未发布兼容修复，为保留数学公式与图表渲染未做功能裁剪。**critical / high / moderate 已全部清零。**
- KaTeX 同时打包 woff2 / woff / ttf 冗余副本约 0.6 MiB，不影响功能。
- 模型下拉的可选项取决于你在 API 配置里填写的模型列表；可用模型胶囊底部的「管理模型列表 / 渠道…」快速增补或切换服务商。
- 当前版本为 `v1.9.4`；跨大版本升级前建议先在「设置 → 数据管理」导出 ZIP 备份。

## 安全

如发现漏洞，请不要公开提交 Issue，使用 [GitHub 私有漏洞报告](https://github.com/meiyoutou/siluna-workbench/security/advisories/new)，详见 [SECURITY.md](SECURITY.md)。

## 贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

本项目以 MIT 许可发布，详见 [LICENSE](LICENSE)。

本项目基于 [CookSleep 的 GPT Image Playground](https://github.com/CookSleep/gpt_image_playground) 修改而来，保留上游 MIT 版权声明，并在其基础上加入月帛 (Siluna) 的修改与发布材料。感谢上游作者与所有第三方依赖作者；完整第三方许可见应用内“设置 → 关于 → 第三方许可”。
