---
name: cross-platform-parity-gate
description: 一端测试、全端保底的跨端质量门禁与多端同屏预览技能。用于“测试一个设备就能保证其他设备没问题”“免真机逐台测试”“检查安卓/iOS/平板/macOS/Windows全端兼容性”“生成6端同屏预览或自动化设备矩阵测试”。通过静态跨端雷区扫描、6大设备形态（iPhone/安卓手机/安卓平板/iPad/macOS/Windows）并发仿真断言、以及单屏多端实时预览台，把人工逐台真机测试收敛为单机一键验收。
---

# Cross-Platform Parity Gate（一端测试 · 全端保底）

当核心业务逻辑多端共用时，跨设备 Bug 95% 集中在三处：**视口与安全区溢出**、**触控与键鼠交互断层**、**平台原生桥接差异（文件/网络/IPC）**。

本技能通过「静态雷区体检 + 6 端并发仿真门禁 + 单屏 6 端实时预览台」三道防线，让开发者只需在一台电脑上测试核心业务，即可自动保底其余所有设备形态。

## 1. 适用边界与前置检查

- **适用项目**：Web、Tauri、Electron、Capacitor、React Native Web 等共享前端 UI 的跨端应用。
- **不替代的真机范围**：蓝牙/相机等纯硬件外设、应用商店签名证书校验仍需构建产物验证；但 UI 排版、触控交互、安全区遮挡、响应式断点与跨端 API 分支均可在单机 100% 闭环验证。
- **依赖检查**：
  - Python 3.8+（运行 `scripts/audit_cross_platform.py` 静态跨端雷区扫描，仅用标准库）。
  - Playwright（运行 6 端仿真 E2E 门禁；若项目未安装，先询问用户是否安装，或仅交付静态扫描与同屏预览台）。

## 2. 三层全端保底工作流

### 第一层：静态跨端雷区扫描（秒级发现「桌面正常、手机必崩」代码）

运行内置扫描脚本检查目标项目源码：

```text
python "<skill-dir>/scripts/audit_cross_platform.py" "<project-root>"
```

重点拦截 15 类高频跨端雷区（`XP01~XP15`）：
1. **Viewport 与安全区缺失 (`XP01`)**：`index.html` 缺少 `viewport-fit=cover`，或全屏容器硬编码 `100vh` 未兼容移动端动态地址栏（`100dvh`）。
2. **仅悬停可见交互 (`XP02` Hover-only Trap)**：操作按钮使用 `opacity-0 group-hover:opacity-100` 或 `hidden group-hover:flex` 但缺少移动端常驻兜底（如 `max-md:opacity-100`），导致触屏设备无法点击。
3. **硬编码固定像素宽度 (`XP03`)**：弹窗或主容器使用大于 `400px` 的固定 `w-[500px]` / `min-w-[480px]` 且无响应式宽度约束，在小屏手机上必产生横向截断。
4. **原生网络/TLS 平台耦合 (`XP04`)**：Rust/原生层混用平台受限的 TLS/文件权限实现，未做 target 条件编译或跨平台兼容配置。
5. **安全区 `env()` 未桥接变量 (`XP05`)**：直接使用 `env(safe-area-inset-*)` 而未桥接 `var(--safe-area-*)`，导致桌面端与 E2E 真机刘海/Home条仿真注入不生效。
6. **安全区辅助类与内边距冲突 (`XP06`)**：`studio-safe-top/bottom` 与 Tailwind `pt-*/pb-*/py-*` 同存覆盖真机安全区内边距。
7. **JS 直接覆盖合成安全区变量 (`XP07`)**：禁止在 JS 中直接执行 `document.documentElement.style.setProperty('--safe-area-top', ...)`（会导致移动端 Tauri/WebView 安全区被置为 `0px` 或把桌面标题栏高度污染进弹窗）；动态安全区注入只允许写入 `--safe-area-inset-*`，桌面窗口标题栏使用 `--titlebar-height`。
8. **全屏弹窗漏加安全区避让 (`XP08`)**：`fixed inset-0` 全屏弹窗内部 `h-full w-full` 未加 `studio-safe-top` / `--safe-area-top` / `studio-modal-safe-inset`，导致移动端弹窗顶栏与状态栏重叠。
9. **Android Edge-to-Edge 原生安全区未桥接 (`XP09`)**：Android WebView 的 `env(safe-area-inset-*)` 原生返回 `0px`，`MainActivity` 必须通过 `WindowInsetsCompat` 读取状态栏/挖孔/手势条真实 `dp` 高度并注入 `--safe-area-inset-*`。
10. **Android 持久化签名与证书指纹锁死 (`XP10`)**：严禁在 CI 中保留 `keytool -genkeypair` 临时签名兜底（否则迁移仓库或漏配 Secret 时每次构建都会生成随机新签名，导致真机覆盖安装报「签名不一致」并丢失本地数据）。必须使用固定 Keystore（GitHub Secrets `ANDROID_KEYSTORE_BASE64` + 本地备份 `~/.copilot/keystore/siluna-release.keystore`），并在 `apksigner verify --print-certs` 后强校验 `EXPECTED_CERT_SHA256` 指纹一致及 `versionCode` 单调递增才允许发布。
11. **外部 AI 唤醒中转页防 WebView 崩页与 Android App Links (`XP11`)**：严禁在 `public/open/index.html` 中对顶层窗口直接赋 `window.location.href = 'intent://...'`（会在 DeepSeek / 豆包 / 微信等安卓内置 WebView 触发 `net::ERR_UNKNOWN_URL_SCHEME` 白屏报错）；必须采用隐藏 `0×0` `<iframe>` 尝试唤起 + 同源网页版直通 + 剪贴板自动识别兜底，同时在 `AndroidManifest.xml` 注入 `siluna://` 与 `android:autoVerify="true"` 并配备 `public/.well-known/assetlinks.json`。
12. **全平台应用内流式更新与 Android PackageInstaller (`XP12`)**：严禁在移动端禁用应用内更新或仅跳转外部浏览器；必须支持多源清单与流式下载，并在 Android 端声明 `REQUEST_INSTALL_PACKAGES` 及 `PackageInstaller.Session` (`installApk`) 应用内安装桥接。
13. **Flex 换行容器 `shrink-0` 引发窄屏横向截断 (`XP13`)**：`flex-wrap` 子容器同时带 `shrink-0` 但未加 `w-full` / `max-w-full` / `min-w-0` 时，其固有最小宽度等于单行子项总和，在 `393px/412px` 手机屏必产生右侧截断。
14. **软键盘防遮挡输入框全链路桥接 (`XP14`)**：
    - Android Edge-to-Edge 下 `MainActivity` 必须同时监听 `WindowInsetsCompat.Type.ime()` 向 WebView 注入 `--keyboard-inset` / `window.__SILUNA_KEYBOARD_INSET__`，并在 `AndroidManifest.xml` 声明 `android:windowSoftInputMode="adjustResize"`；
    - 前端 `useViewportLayout` 必须融合①原生 `--keyboard-inset`、②`window.innerHeight - visualViewport.height`（iOS WebKit）、③同方向视口基线高度收缩（Android `adjustResize`）三通道识别软键盘；
    - **首页（`HomeHubView`）与工作区（`StudioShell`）所有主输入卡**均须接入 `keyboardOpen / keyboardInset` 底部避让并在聚焦或键盘弹起时自动滚入可视区，确保输入框下缘始终高于软键盘顶边。
15. **跨端更新检测始终提示最新版 (`XP15`)**：
    - `public/latest.json` 的 `version` 必须与 `package.json` 自动同步并受 `release-check` 门禁强校验，严禁构建产物内残留旧版本清单；
    - `src-tauri/src/update.rs` 与前端更新模块必须并发请求 `public/latest.json`（GitHub Raw）、`api.github.com/repos/.../releases/latest`（兼容 `tag_name`）、CDN 与国内镜像源，附加 `?t=<timestamp>` 防缓存参数，并在竞速窗口内按 `compare_versions` **取最高语义化版本号**（防止旧 CDN 缓存抢先返回旧版）；
    - 当远端存在比本地已下载缓存（`readyVer`）更高的版本时，前端必须自动废弃旧缓存并直接提示最新可用版本。

### 第二层：6 端真机级并发仿真门禁（双内核 + 物理刘海/Home条遮挡 + 软键盘弹起）

读取 `references/device-matrix-template.md`，在项目中建立或更新 `e2e/device-matrix.e2e.ts`（并在 `package.json` 暴露 `test:devices` 脚本）。

为确保单机测试与真机触屏、刘海安全区、软键盘完全一致，门禁必须补齐以下 4 项真机物理特性：
1. **双渲染内核（WebKit + Chromium）与真机 UA/Platform**：iOS 与 iPadOS 强制使用 Apple **WebKit** 内核（`playwright.webkit`）并注入真机 User-Agent / `navigator.platform` / `maxTouchPoints`；Android、macOS、Windows 使用 Chromium 内核。
2. **CSS 安全区变量桥接 + 物理硬件禁区遮挡层 (`pointer-events: auto`)**：
   - 将全局 `--safe-area-top/bottom` 桥接为 `var(--safe-area-inset-top, env(safe-area-inset-top, 0px))`，使仿真器注入的安全区与真机硬件 `env()` 具有 100% 相同的布局推挤效果。
   - 在顶部刘海/灵动岛/状态栏、底部 Home Indicator/手势条、macOS 左上角 `76×38px` 红黄绿灯区域挂载 `position: fixed; z-index: 2147483647; pointer-events: auto` 的物理遮挡层——任何侵入安全区的按钮在 `tap()` / `click()` 时会立即被物理遮挡层拦截并报错。
3. **触控端软键盘弹起仿真 (`visualViewport` 收缩 + 键盘物理遮挡层)**：
   - 在所有触控设备（手机与平板）上仿真系统软键盘弹起（收缩 `window.visualViewport.height` 280px 并派发 `resize`，同时在底部挂载 280px 物理遮挡层），断言**首页主输入卡与工作区底部输入栏**在手机与平板上均自动抬升/滚入至软键盘上方（`box.y + box.height <= viewport.height - 280`）、底部导航自动收起且输入框可正常点击输入。

标准 6 端设备矩阵必须同时覆盖：

| 设备形态 | 渲染内核 | 视口尺寸 | 输入方式 | 物理安全区禁区（顶/底/左/右） | 关键断点与真机特性验证 |
|---|---|---|---|---|---|
| **iPhone 15 Pro** | **Apple WebKit** | `393 × 852` | `hasTouch: true, isMobile: true` | `59px / 34px / 0 / 0`（灵动岛+Home条） | 手机底部导航、软键盘抬升、防灵动岛/Home条遮挡 |
| **Android 手机 (Pixel 8)** | **Chromium** | `412 × 915` | `hasTouch: true, isMobile: true` | `28px / 24px / 0 / 0`（挖孔状态栏+手势条） | 手机小屏换行、软键盘避让、底部输入栏 |
| **Android 平板 (11" 竖/横)** | **Chromium** | `800 × 1280` | `hasTouch: true, isMobile: true` | `24px / 20px / 0 / 0` | 平板专属抽屉、软键盘抬升与触控热区 |
| **iPad Air** | **Apple WebKit** | `820 × 1180` | `hasTouch: true, isMobile: true` | `24px / 20px / 0 / 0` | WebKit 平板多列网格、软键盘抬升与抽屉折叠 |
| **macOS 笔记本** | **Chromium** | `1280 × 800` | 键鼠指针 | `38px / 0 / 76px / 0`（红黄绿灯禁区） | 38px 沉浸顶栏、`76px` 红黄绿灯留白、紧凑三栏 |
| **Windows 桌面** | **Chromium** | `1440 × 900` | 键鼠指针 | `0 / 0 / 0 / 0` | 标准桌面全展开工作台与窗口控制三键 |

**每台设备自动执行的 4 条硬性不变量断言**：
1. **零横向溢出断言**：`document.documentElement.scrollWidth <= window.innerWidth + 1`。
2. **核心控件视口内完整可见**：底部输入栏、主导航栏、主操作按钮的 `boundingBox` 必须完全落在 `[0, innerWidth] × [0, innerHeight]` 内，且不与安全区重叠。
3. **原生输入方式走通核心链路**：触屏设备强制使用触控事件（`tap` / pointerdown），桌面设备使用 `click`，走通「切页 → 打开技能/设置弹窗 → 填入内容 → 关闭弹窗」。
4. **字号与触控热区下限**：主操作按钮在触屏设备上的最小可点击尺寸不小于 `32×32px`。

### 第三层：单屏 6 端实时同屏预览台 + 跨端镜像操作同步（操作 1 台 = 6 台同步动）

当用户希望在电脑上直观操作并同时看到所有设备的响应时，按 `references/device-matrix-template.md` 生成免构建侵入的同屏预览页（如 `public/device-preview.html`）：
- 同屏或一键切换展示 iPhone、安卓手机、安卓平板、iPad、macOS、Windows 6 个真实运行视口。
- 自动向每个视口注入对应设备的安全区 CSS 变量与平台标识，直观标出灵动岛、安卓底部手势条与 macOS 红绿灯位置。
- **跨端实时镜像操作（Mirrored Interaction）**：在任意 1 台设备内点击按钮、输入文字（兼容 React 受控组件 `nativeSetter`）、滚动页面，自动通过语义描述符（`aria-label` / `title` / 按钮文本 / `data-*` / 结构路径）跨形态匹配其余 5 台设备中的等价控件（如手机底栏「工作区」自动映射触发平板/桌面左侧栏「工作区」），实现「点 1 次、6 端同步响应」。

## 3. 交付与验收标准

每次执行本技能后，向用户简明汇报：
1. **静态雷区扫描结果**：列出发现的跨端隐患（文件+行号）及修复状态。
2. **6 端仿真门禁结果**：展示 6 台设备的自动化测试通过情况（PASS / FAIL 矩阵表）。
3. **日常单机自测指令**：告诉用户只需运行一条命令（如 `npm run test:devices`）即可在几十秒内完成全端回归。
