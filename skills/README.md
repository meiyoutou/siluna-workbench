# 月帛 (Siluna) · 研发、测试与跨端门禁 Skill 套件

本目录收录了 **月帛 (Siluna)** 在跨端研发、技能体系构建、架构审计、边界测试与外部 AI 唤醒桥接全流程中使用的核心 AI Skills 及其配套工具脚本。可将这些目录直接安装到 Claude Code / Cursor / GitHub Copilot / Codex 的技能目录（如 `~/.copilot/skills/` 或 `.claude/skills/`）中复用。

---

## 一、跨端质量门禁与多端同屏预览（Category 1）

### `cross-platform-parity-gate`
- **定位**：「一端测试、六端保底」的跨端质量门禁与多端实时同屏预览技能（覆盖 iOS / Android 手机 / Android 平板 / iPadOS / macOS / Windows）。
- **技能包结构**：
  - `SKILL.md`：三层全端保底工作流规范（静态跨端雷区扫描 + 6 端双内核仿真门禁 + 单屏 6 端实时同屏预览台）。
  - `scripts/audit_cross_platform.py`：零依赖 Python 静态跨端雷区扫描器（拦截 `XP01~XP14` 跨端隐患，如 `100vh` 视口截断、Hover-only 触屏盲区、固定像素宽度溢出、安全区漏配、IPC 大包阻塞等）。
  - `references/device-matrix-template.md`：6 端设备矩阵 E2E 测试与同屏预览台标准模板。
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
- **配套工具**：
  - `scripts/optimizer.mjs`：静态规则审计（`audit`）与执行轨迹分析（`analyze` / `compare`）。
  - **仓库内落地配套**：`scripts/sync-skill-kit.mjs`（将 `public/skill-kit/skills/` 下 27 个内置专业生图技能编译合并为单文件索引 `public/skill-kit/BUNDLE.json`，实现单次请求秒级加载）。

---

## 三、外部 AI 唤醒与跨端桥接技能（Category 3）

### `siluna-wakeup`
- **定位**：外部 AI（ChatGPT / Claude / DeepSeek / 豆包 / Kimi / 元宝 / Copilot 等）唤醒月帛 (Siluna) 画布工作台并自动填入提示词或直接生图的桥接技能。
- **技能包结构**：
  - `SKILL.md`：防 Markdown 截断 URL 编码规范、参考图提醒规则、安卓内置 WebView 防报错四通道保底规范（与 `public/wakeup-skill/SKILL.md` 保持同步）。
- **仓库内配套产物**：
  - `public/open/index.html`：全平台唤醒中转页（支持隐藏 `iframe` 无感唤起 App、剪贴板口令兜底、同源网页版直通与系统浏览器引导）。
  - `src/lib/importLink.ts` & `src/hooks/useImportLinks.ts`：`https://siluna.meiyoutou.top/open/?prompt=...`、`siluna://`、`siluna-workbench://` 与 `web+siluna://` 多协议解析器。
  - `src/lib/mcpBridge.ts` & `src-tauri/src/mcp.rs`：本地 MCP Server 实时画布接图桥接服务。

### `gpt-image-playground`
- **定位**：随附客户端的本地 CLI、自定义服务商（Custom Provider）配置与自动化脚本调用规范（含 `references/cli.md`、`references/custom-provider.md`、`references/settings.md`）。

