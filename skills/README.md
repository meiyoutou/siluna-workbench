# 月帛 (Siluna) · 研发、测试与跨端门禁 Skill 套件

本目录收录了 **月帛 (Siluna)** 在跨端研发、技能体系构建、架构审计、边界测试与外部 AI 唤醒桥接全流程中使用的核心 AI Skills 及其配套工具脚本。可将这些目录直接安装到 Claude Code / Cursor / GitHub Copilot / Codex 的技能目录（如 `~/.copilot/skills/` 或 `.claude/skills/`）中复用。

---

## 一、跨端质量门禁与多端同屏预览（Category 1）

### `cross-platform-parity-gate`
- **定位**：「一端测试、六端保底」的跨端质量门禁与多端实时同屏预览技能（覆盖 iOS / Android 手机 / Android 平板 / iPadOS / macOS / Windows）。
- **技能包结构与通用配套产物**：
  - `SKILL.md`：三层全端保底工作流规范（静态跨端雷区扫描 + 6 端双内核仿真门禁 + 单屏 6 端实时同屏预览台）。
  - `scripts/audit_cross_platform.py`：零依赖 Python 静态跨端雷区扫描器（拦截 `XP01~XP15` 跨端隐患，如 `100vh` 视口截断、Hover-only 触屏盲区、固定像素宽度溢出、安全区漏配、IPC 大包阻塞、**软键盘遮挡输入框 `XP14`**、**跨端更新检测始终提示最新版 `XP15`** 等）。
  - `assets/device-preview.html`：**通用单屏 6 端实时同屏预览台**（开箱即用，含 iPhone 15 Pro 灵动岛、Pixel 8 挖孔屏、iPad Air、Android 平板、MacBook Air 红黄绿灯、Windows 显示器拟真硬件外壳，`pointerType='touch'` + `44px` 电容触点环、一键 280px 软键盘弹出，以及**一处点击/输入/滚动、其余 5 端实时镜像同步**）。
  - `templates/device-matrix.e2e.ts`：**通用 Playwright 6 端双内核（WebKit + Chromium）自动化门禁模板**（含安全区物理阻断层 `__xp_hw_blockers__` 与软键盘仿真 `__setSimulatedKeyboardHeight`）。
  - `templates/platform-early-bind.ts`：**通用 `?device=` 早绑定与安全区 CSS 变量桥接模块**（在首帧渲染前同步注入设备特征与 `--safe-area-inset-*`）。
  - `references/device-matrix-template.md`：6 端设备矩阵设计说明与断言规范。
- **仓库内配套产物与运行命令**：
  ```bash
  # 1. 静态跨端雷区扫描
  npm run audit:cross-platform

  # 2. 6 端双内核（WebKit + Chromium）真机仿真 E2E 门禁（e2e/device-matrix.e2e.ts）
  npm run test:devices

  # 3. 单屏 6 端拟真同屏预览台（支持一处点击/输入/滚动、六端实时镜像同步）
  # 启动 npm run dev 后浏览器访问 http://localhost:5173/device-preview.html
  ```

---

## 二、技能架构审计、边界漏洞挖掘与速率优化三件套（Category 2）

### 1. `skill-auditor`（业务准确性与执行效率架构评审）
- **定位**：围绕业务准确性与执行效率评审既有 Skill 的架构合理性、模块职责、数据流转及槽位契约。
- **配套工具**：
  - `scripts/skill_session.py`：支持 `self-check`、`prepare`、`complete`、`compare` 全流程核验，内置确定性格式与引用检查（`F01–F08`）与设计评审（`A01–A08`），并生成离线交互式 `report.html` 审计报告。
  - `lib/skill_auditor/`：完整静态扫描器、执行轨迹观测器与离线 DAG 报告渲染引擎。

### 2. `skill-tester`（需求符合性、边界与对抗/破坏性测试）
- **定位**：提取业务场景契约、外部约束与技能承诺，执行需求符合性测试、边界值探索、故障恢复与对抗测试。
- **配套工具**：
  - `scripts/check_results.py`：测试计划摘要与 PASS / BLOCKED / FAIL 门禁校验脚本。
  - `references/test-design.md` & `references/execution.md`：边界探测、超时恢复、幂等性与防回归测试设计手册。

### 3. `skill-execution-optimizer`（业务 Skill 执行速率与规范审查）
- **定位**：审查业务 Skill 的规范性与拖慢执行速率的设计缺陷（重复读取、无效重试、串行瀑布请求等）。
- **技能包结构与通用配套产物**：
  - `scripts/optimizer.mjs`：静态规则审计（`audit`）与执行轨迹分析（`analyze` / `compare`）。
  - `scripts/bundle-skill-kit.mjs`：**通用技能包单次请求合并索引构建器**（将 `MANIFEST.json` 与所有子技能 `skill.json` + `prompt.md` 预编译为单文件 `BUNDLE.json`，彻底消除 N+1 网络请求瀑布）。
  - `templates/ai-skill-generator.ts`：**通用「一键复制给外部 AI 生成结构化技能 + JSON 自动解析器」模板**（含模式 A 上下文自动总结、模式 B 引导式提问提示词，以及代码块 JSON 自动解析器）。

---

## 三、外部 AI 唤醒与跨端桥接技能（Category 3）

### `siluna-wakeup`
- **定位**：外部 AI（ChatGPT / Claude / DeepSeek / 豆包 / Kimi / 元宝 / Copilot 等）唤醒客户端工作台并自动填入提示词或直接执行的跨端桥接技能。
- **技能包结构与通用配套产物**：
  - `SKILL.md`：防 Markdown 截断 URL 编码规范、参考图提醒规则、安卓内置 WebView 防报错四通道保底规范。
  - `assets/wakeup-bridge.html`：**通用全平台 AI 内置 WebView 唤醒中转页**（解决 DeepSeek / 豆包 / 微信等安卓内置 WebView 直接跳转自定义协议报 `ERR_UNKNOWN_URL_SCHEME` 白屏问题；内置隐藏 `0×0` `<iframe>` 无感唤起、剪贴板静默写入口令、同源网页版直通、系统浏览器引导四通道）。
  - `templates/wakeup-receiver.ts`：**通用客户端多协议唤醒解析与切回前台剪贴板自动识别模块**（支持 HTTPS、`scheme://`、`web+scheme://` 解析，以及 `visibilitychange / focus` 自动识别剪贴板口令并防重填入）。
  - `templates/assetlinks.example.json`：Android App Links (`/.well-known/assetlinks.json`) 系统级直通配置模板。

### `gpt-image-playground`
- **定位**：随附客户端的本地 CLI、自定义服务商（Custom Provider）配置与自动化脚本调用规范（含 `references/cli.md`、`references/custom-provider.md`、`references/settings.md`）。

