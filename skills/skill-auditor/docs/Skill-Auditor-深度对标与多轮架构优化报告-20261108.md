# Skill Auditor

- **报告日期**：2026-11-08
- **目标技能**：`skill-auditor`（入口见 [SKILL.md](../SKILL.md)，本机安装路径 `C:/Users/g00053887/.agents/skills/skill-auditor`）
- **对标外部项目**：`alibaba/skill-up`（基准提交 `80a6a8d31ba762780d812dc0892c9b71cfa398d1`）
- **静态规范梳理来源**：[Claude_Skills_开发完全指南.md](../Claude_Skills_开发完全指南.md)（共 2,509 行，9 章 + 3 个附录）与 Agent Skills 官方规范（`docs/specification.mdx`，提交 `217be548739f21d6008915c29aefe320ea1a90af`）
- **实测验证样本**：401 项自动化软件测试全量通过 + `xHR/s004-resume-screening` 端到端复审

---

## 1. 背景、目标与基线清理记录

本次任务围绕 `skill-auditor` 的静态审查深度与动态监控真实性展开系统性对标与多轮迭代优化，核心目标包括四项：

1. **外部评测工具源码级实证拆解**：下载并编译运行 `alibaba/skill-up`，核清其静态检查与动态评测的真实边界、核心流水线、事件流与报告协议，避免仅凭 README 印象照搬。
2. **编写规范文档系统提炼**：通读 [Claude_Skills_开发完全指南.md](../Claude_Skills_开发完全指南.md) 全部章节与附录，严格区分官方硬性格式规范、工程化编写规范与教程示例中的反模式，转化为可落地的静态审查规则。
3. **三轮架构演进与代码注释正规化**：针对前期使用暴露的“静态审查缺少显式编写规范维度”和“动态监测缺少独立后台采集进程”两大核心短板，分三轮完成架构演进、全量回归测试与本机安装同步。
4. **历史版本备份与过期目录清理**：在改动前完成已安装版本快照备份，清理工作区中已过期的旧项目目录，并精简 `skill-auditor` 目录下的冗余文件与测试代码。

### 1.1 版本基线备份与目录精简台账

| 操作类别 | 原始路径 | 处理结果与状态 |
| --- | --- | --- |
| 优化前已安装版本备份 | `C:/Users/g00053887/.agents/skills/skill-auditor` | 完整归档至 `D:/project_local/skill-auditor-archives/pre-optimization-20261107`（153 文件） |
| 过期目录备份与清理 1 | `D:/project_local/skill-execution-optimizer` | 备份至 `retired-projects-20261107` 后已从工作区根目录删除（308 文件） |
| 过期目录备份与清理 2 | `D:/project_local/skill-execution-optimizer-delivery` | 备份至 `retired-projects-20261107` 后已从工作区根目录删除（246 文件） |
| `skill-auditor` 瘦身清理 | `verification/`、`tests/`、`reports/`、`releases/`、`examples/`、旧 CLI 遗留模块 | 清理 2,140+ 个历史验证/测试与遗留文件，目录体积从 92.4 MB 精简至 0.56 MB（44 个核心文件） |

---

## 2. `alibaba/skill-up` 深度拆解与真实验证

### 2.1 核心结论：`skill-up` 是动态评测框架还是静态+动态框架？

通过源码审阅与本机编译实测可以明确：**`alibaba/skill-up` 本质上是一个面向黑盒/灰盒执行的动态基准测试运行器（Dynamic Benchmark Runner），不具备目标 `SKILL.md` 及脚本代码的静态架构与代码质量分析能力**。

其 CLI 虽然包含 `validate` 子命令，但 `validate` 检查的对象是**评测套件自身的 YAML 配置（`eval.yaml` 与 `cases/*.yaml`）**，而非被测 Skill 的业务架构、模块边界、数据流或代码缺陷。对于被测 Skill 本身，`skill-up` 仅在 `internal/CheckSkillDir` 中检查目录下是否存在非空的 `SKILL.md` 文件。

```mermaid
flowchart LR
  subgraph SU["alibaba/skill-up（动态评测运行器）"]
    direction TB
    SU1["validate: 校验 eval.yaml / cases/*.yaml"] --> SU2["Worktree/TempDir 隔离"]
    SU2 --> SU3["Setup 钩子 & 注入/剔除被测 Skill"]
    SU3 --> SU4["Adapter 执行（Claude/Codex/OpenCode/Custom）"]
    SU4 --> SU5["Grader 评分（确定性文本/命令 + LLM Rubric）"]
    SU5 --> SU6["Iteration 聚合（Pass@k / Pass^k / with vs without）"]
  end

  subgraph SA["skill-auditor（静态架构与规范审查 + 动态独立监控审计）"]
    direction TB
    SA1["prepare: 快照哈希 + F01~F08 确定性检查 + S001~S108 候选扫描"] --> SA2["intake: 证据化验收标准 + 运行前提门禁"]
    SA2 --> SA3["watch-start --monitor: 启动独立后台采集进程 + lifecycle.jsonl"]
    SA3 --> SA4["真实业务执行: 实时尾随宿主工具流 + script-run 子进程计量"]
    SA4 --> SA5["complete: A01~A08 编写规范核验 + 架构/数据流图 + 独立证据对照"]
  end
```

### 2.2 `alibaba/skill-up` 架构与模块实现机制

项目由 Go 1.25+ 编写，核心分层如下：

| 模块路径 | 核心职责 | 关键实现机制 |
| --- | --- | --- |
| `internal/config` + `internal/validation` | 评测配置解析与预检 | 解析 `eval.yaml`、`cases/*.yaml`、变量插值与模型路由；检查命令语法（`bash -n`）、路径存在性与沙箱开关一致性 |
| `internal/runner` | 动态执行编排与隔离 | 支持 `git worktree` 或临时目录克隆隔离；支持 `with-skill` 与 `without-skill` 对照模式（在 `without-skill` 模式下临时移走目标 Skill 目录以测量净增益 $\Delta$） |
| `internal/adapter` | 多宿主引擎适配 | 内置 `claude`、`codex`、`opencode`、`custom`（支持 `local` 命令与 `http` 接口），统一归一化为 `SessionResult`（含 `Steps`、`Usage`、`ToolCalls`、`DurationMs`） |
| `internal/grader` | 混合评分器 | 确定性断言（`contains`、`regex`、`command`、`file_exists`）+ LLM Judge（`rubric`、`assertion`）+ `step_grading`（校验 `tool_used`、`tool_sequence`、`max_steps`、`token_budget`） |
| `internal/events` | 生命周期事件总线 | 定义单调递增 `Seq` 的 9 类结构化事件（`run.started`、`case.started`、`case.completed` 等），支持 `jsonl` 实时落盘与 `webhook` 推送 |
| `internal/report` | 统计聚合与对比报告 | 计算均值、标准差、中位数、$\text{Pass}@k = 1 - \frac{\binom{n-c}{k}}{\binom{n}{k}}$ 与 $\text{Pass}^k = \left(\frac{c}{n}\right)^k$，支持多次运行基线对比 |

### 2.3 本机编译、单元测试与受控全链路运行验证

为确保完全吃透 `alibaba/skill-up` 的运行细节与跨平台边界，在本机完成了构建、单测与真实受控评测闭环：

1. **二进制编译与核心包单测**：使用本机 Go `1.26.5` 编译生成 `skill-up.exe`，运行核心包单元测试（`internal/config`、`internal/events`、`internal/grader`、`internal/report`、`internal/storage`、`internal/validation` 全部通过）。
2. **Windows 环境真实运行踩坑与根因定位**：
   - **坑位 1（向上 10 层搜索 `SKILL.md` 误命中父项目）**：`resolveSkillDir` 会从 `eval.yaml` 所在目录向上最多遍历 10 层查找 `SKILL.md`。当评测集放在 `skill-auditor` 子目录时，`skill-up` 误将上层的 `SKILL.md` 当作技能根目录，导致相对路径解析失败。通过将受控协议运行环境隔离至无祖先 `SKILL.md` 的临时目录解决。
   - **坑位 2（Windows 默认 `cmd.exe` 与 POSIX 命令不兼容）**：`skill-up` 的内置文件采集依赖 POSIX `find` 与单引号参数，在 Windows 默认命令解释器下直接报错。通过显式注入 Git Bash（`D:/software/Git/bin`）解决。
   - **坑位 3（`custom.local` 输出文件读取契约隐式分支）**：`custom_local.go` 的 `readRawResult` 仅在 `eval.yaml` 显式配置 `custom.local.output_file` 时才读取 `${output_file}`，否则即使命令行模板传入了 `${output_file}`，它仍只读取子进程 `stdout`。
3. **受控动态评测运行结果**：在修复上述契约后，运行 3 个受控用例 × 2 轮迭代（共 6 次执行，运行 ID `e6b61332c8`），取得 **4 PASS、2 预期 FAIL（用于验证失败断言与步数超限拦截）、0 ERROR**。

### 2.4 对 `skill-auditor` 的取舍决策（吸收什么、拒绝什么）

| 维度 | `alibaba/skill-up` 做法 | `skill-auditor` 取舍决策 | 工程依据 |
| --- | --- | --- | --- |
| 静态分析 | 无（仅检查 `SKILL.md` 非空） | **保持并强化 `skill-auditor` 原有优势** | 真实业务 Skill 的缺陷往往隐藏在 `SKILL.md` 与 `references/`、`scripts/` 的口径分裂及状态守卫遗漏中，必须依靠深度静态审查 |
| 生命周期事件流 | 单调序号 `Seq` 的结构化 `jsonl` 事件流 | **吸收采用**（落地于 [monitoring.py](../src/skill_auditor/monitoring.py) 与 `lifecycle.jsonl`） | 为每一次动态评测提供可回放、可校验顺序完整性的结构化时间轴 |
| 过程级约束核验 | `step_grading`（工具序列、步数与耗时预算） | **吸收并升级为双层轨迹对照** | 结合宿主 transcript 全量工具调用与 `script-run` 精确子进程计时，同时诚实披露是否包含模型推理开销 |
| 综合打分（0~100 分） | 将不同断言折算为百分比总分 | **明确拒绝** | 业务准确性不可与耗时做算术加权抵消；一处高危口径错误即应明确阻断，不能被“92 分高分”掩盖 |

---

## 3. [Claude_Skills_开发完全指南.md](../Claude_Skills_开发完全指南.md) 深度梳理与规则提炼

### 3.1 文档结构与三层规范甄别

[Claude_Skills_开发完全指南.md](../Claude_Skills_开发完全指南.md) 共 2,509 行，涵盖基础概念、五步开发法、渐进式披露、测试调试、设计模式、生产级案例及速查附录。在提取优化点时，不能将教程中的所有写法无差别奉为硬性标准，必须拆分为三个层次：

1. **第一层：官方硬性格式规范（Deterministic Format Contract）**
   - 对照 Agent Skills 官方规范（`docs/specification.mdx`）：`SKILL.md` 必须包含合法 YAML frontmatter；`name` 必填（1–64 字符，仅限小写字母、数字、连字符，禁止前导/尾随/连续连字符，且**必须与父目录名一致**）；`description` 必填（1–1024 字符，说明功能与触发场景，不含 XML 标签，不出现 `claude`/`anthropic` 保留字）；可选字段仅限 `license`、`compatibility`、`metadata`、`allowed-tools`。
2. **第二层：高价值工程化编写规范（Evidence-Backed Authoring Standards）**
   - 指南第 2、3、4、5 章强调的“触发边界清晰”、“输入契约自包含”、“主干流程与分支职责分明”、“输出格式与完成条件可核验”、“异常恢复与降级安全”、“三层渐进式披露（入口控长、避免与 `references/` 重复堆砌）”、“文档与脚本参数及数据一致”、“测试与可维护性闭环”。
3. **第三层：教程自身的反模式与过期写法（需识别并剔除）**
   - 指南第 2127 行（附录 C `quick_validate.py`）将 `context` 列入 frontmatter 允许字段，这属于 Claude Code 特定扩展而非通用 Agent Skills 标准，若硬编码拒绝或强制要求会导致误报；
   - 指南第 1923 行（8.3 节 `SKILL.md` 示例）写有 `--model claude-3-opus-20240229`，但第 1998 行对应的示例脚本 `review_pr.py` 实际 `argparse` 只定义了 `--pr-diff` 与 `--output`，**并未定义 `--model` 参数**。这一真实反例直接启发了本次 Round 3 的 **`S007`（文档命令与脚本 `argparse` 参数契约一致性检查）**。

### 3.2 提炼落地的 `F01`–`F08` 与 `A01`–`A08` 双层静态审查体系

在 [standards.py](../src/skill_auditor/standards.py) 中，将上述梳理结果正式固化为**确定性格式检查（`F01`–`F08`）**与**编写规范逐项评审（`A01`–`A08`）**：

| 编号 | 层级 | 审查项名称 | 判定方式 | 对应规则 / 检查逻辑 |
| --- | --- | --- | --- | --- |
| `F01` | 确定性检查 | 入口与前置元数据格式 | 自动判定（`PASS`/`FAIL`） | 检查 `SKILL.md` 存在性及顶部 YAML frontmatter 解析合法性（`S001`） |
| `F02` | 确定性检查 | 技能名称规范 | 自动判定（`PASS`/`FAIL`） | 1–64 位小写字母、数字、单连字符，且不含保留字（`S002`） |
| `F03` | 确定性检查 | 触发描述规范 | 自动判定（`PASS`/`FAIL`） | 非空、≤1024 字符、不含 XML 尖括号标签，兼顾功能与触发语境（`S003`） |
| `F04` | 确定性检查 | 目录名一致性 | 自动判定（`PASS`/`FAIL`） | 核对 `frontmatter.name` 与技能目录名是否完全一致（新增 `S006`） |
| `F05` | 确定性检查 | 可选元数据字段类型 | 自动判定（`PASS`/`FAIL`） | 校验 `compatibility`、`metadata`、`allowed-tools` 等可选字段类型合法性 |
| `F06` | 确定性检查 | 本地引用完整性 | 自动判定（`PASS`/`FAIL`） | 校验 Markdown 相对路径链接指向的本地文件全部存在且不越界（`S004`） |
| `F07` | 确定性检查 | 脚本语法可解析性 | 自动判定（`PASS`/`FAIL`） | 对包内全部 `.py` 脚本执行 AST 语法解析（`S005`） |
| `F08` | 确定性检查 | 脚本命令参数契约 | 自动判定（`PASS`/`FAIL`） | 提取文档中的 `python scripts/xxx.py --flag` 并与脚本 AST 中的 `argparse` 定义逐项比对（新增 `S007`） |
| `A01` | 编写规范评审 | 触发描述与适用边界 | 证据核验（`conforms`/`improve`/`violates`） | 核查是否写清做什么、何时触发、何时不触发，避免过宽或过窄 |
| `A02` | 编写规范评审 | 输入契约与前置条件 | 证据核验（`conforms`/`improve`/`violates`） | 核查输入格式、必填项、默认来源及禁止向用户索取的内部对象是否清晰 |
| `A03` | 编写规范评审 | 流程步骤与模块分工 | 证据核验（`conforms`/`improve`/`violates`） | 核查多工作流分流、宿主语义判断与脚本确定性计算的边界是否闭合 |
| `A04` | 编写规范评审 | 输出契约与验收门禁 | 证据核验（`conforms`/`improve`/`violates`） | 核查交付物结构、成功退出码要求、凭据核验及禁止模型自由兜底约束 |
| `A05` | 编写规范评审 | 异常处理与安全边界 | 证据核验（`conforms`/`improve`/`violates`） | 核查外部副作用默认关闭、锁与原子替换、技术错误与业务不通过的区分 |
| `A06` | 编写规范评审 | 渐进式披露与上下文效率 | 证据核验（`conforms`/`improve`/`violates`） | 核查 `SKILL.md` 是否控制在合理篇幅，是否与 `references/` 大面积重复堆砌 |
| `A07` | 编写规范评审 | 文档、脚本与配置一致性 | 证据核验（`conforms`/`improve`/`violates`） | 核查 `SKILL.md`、`references/`、`scripts/` 与数据配置之间的规则口径是否完全对齐 |
| `A08` | 编写规范评审 | 验证闭环与可维护性 | 证据核验（`conforms`/`improve`/`violates`） | 核查是否具备自检/回归测试，以及版本修改后是否真实执行验证闭环 |

---

## 4. `skill-auditor` 三轮迭代优化方案与架构实现

### 4.1 整体架构演进概览

```mermaid
flowchart TB
  subgraph R1["第一轮优化：显式静态规范与编写质量契约（standards.py）"]
    F["确定性格式检查 F01~F08"]
    A["编写规范评审 A01~A08（强制源码行号证据绑定）"]
    R1Out["报告第04节新增：静态规范与编写质量表"]
    F --> R1Out
    A --> R1Out
  end

  subgraph R2["第二轮优化：独立后台监控进程（monitoring.py）"]
    WStart["watch-start --monitor"] --> Proc["独立子进程 monitor-worker（自有 PID）"]
    Proc --> Tail["TraceTail 增量尾随宿主 transcript JSONL（支持截断/轮转检测）"]
    Proc --> Heartbeat["100ms 周期更新 monitor.json 心跳 + trace-events.jsonl"]
    WStop["watch-stop"] --> Drain["stop_monitor 排空尾随缓冲 + 汇总监控健康度"]
  end

  subgraph R3["第三轮优化：跨文件 AST 参数校验（S007）与单调生命周期流（lifecycle.jsonl）"]
    S007["scanner.py: Markdown 命令行 --flag vs 脚本 AST argparse 定义核对"]
    Life["observer.py: 单调递增 seq 的 lifecycle.jsonl 事件流"]
    R3Out["报告第05节新增：独立采集进程状态与生命周期核验"]
    S007 --> F
    Life --> R3Out
    Drain --> R3Out
  end
```

### 4.2 第一轮优化（Round 1）：静态规范显式化与强制源码证据核验

- **新增模块**：[standards.py](../src/skill_auditor/standards.py)
- **核心改动**：
  1. 在 [catalog.py](../src/skill_auditor/catalog.py) 与 [scanner.py](../src/skill_auditor/scanner.py) 中新增 `S006`（`Skill名称与目录名不一致`）及可选 frontmatter 字段（`compatibility`、`metadata`、`allowed-tools`）类型检查。
  2. 在 [skill_flow.py](../src/skill_auditor/skill_flow.py) 的 `prepare_session` 中自动生成 `standard_checks`（`F01`–`F08`）与 `authoring_standards`（`A01`–`A08`）并写入 `review-input.json`。
  3. 在 `complete_session` 中对 `standard_contract == "1.0"` 的会话强制执行 `validate_authoring_review`，要求 `review.json` 必须完整覆盖 `A01`–`A08`，且每一项结论都必须附带经逐行核对通过的源码行号证据（`path` + `line` + `excerpt`）。
  4. 在 [skill_reports.py](../src/skill_auditor/skill_reports.py) 第 `04` 节渲染“静态规范与编写质量”双表（确定性格式检查表 + 编写规范逐项评审表），并确保报告标题直接使用被审技能名称（不拼接“静态＋本地动态实测”后缀）。

### 4.3 第二轮优化（Round 2）：独立后台监控采集进程（`monitoring.py`）

- **新增模块**：[monitoring.py](../src/skill_auditor/monitoring.py)
- **解决痛点**：此前的 `watch-start` 仅在运行目录写入静态 JSON 状态文件，依赖事后读取日志，没有真正独立的后台采集进程与存活心跳。
- **核心机制**：
  1. **真实受控后台子进程**：`watch-start --monitor` 通过 `subprocess.Popen`（Windows 下使用 `CREATE_NEW_PROCESS_GROUP`）拉起独立的 `skill_session.py monitor-worker --run <run_dir>` 进程，记录独立 `pid`、`started_at`、`heartbeat_at` 与 `events_ingested`。
  2. **增量 JSONL 尾随器（`TraceTail`）**：按字节偏移量（`offset`）增量读取宿主会话日志，内置未完成行缓冲（`_partial`）与文件截断/轮转重置检测（`size < self.offset`），避免重复全量扫描大文件。
  3. **进程存活性跨平台探测（`process_alive`）**：在 Windows 下通过 `ctypes.windll.kernel32` 调用 `OpenProcess(SYNCHRONIZE)` 与 `WaitForSingleObject` 精确判断 PID 是否存活；在 POSIX 下使用 `os.kill(pid, 0)`。
  4. **执行前健康门禁与结束排空**：[observer.py](../src/skill_auditor/observer.py) 的 `mark_execution(run, "start")` 在启用监控时强制校验后台监控进程存活且状态正常，否则阻断启动；`finish_observation` 自动发送停止信号、等待最后一次增量排空并将监控摘要写入 `observation-result.json`。

### 4.4 第三轮优化（Round 3）：脚本 CLI 参数 AST 契约检查（`S007`）与单调生命周期流（`lifecycle.jsonl`）

- **跨文件脚本 CLI 参数契约检查（`S007` / `F08`）**：
  - 在 [scanner.py](../src/skill_auditor/scanner.py) 中实现 `_argparse_option_contract` 与 `_script_cli_contracts`。
  - 通过 Python AST 静态解析 `scripts/*.py` 中所有 `add_argument("--flag")` 定义，识别脚本是否接收透传参数（`parse_known_args`、`REMAINDER` 或 `sys.argv`）。
  - 同时扫描 `SKILL.md` 与 `references/*.md` 中的命令示例，自动跳过带有否定语义的句子（如“历史禁用参数 `--legacy` 均禁用”），精准捕获文档示例使用了脚本根本不存在的命令行选项的问题。
- **单调递增生命周期事件流（`lifecycle.jsonl`）**：
  - 借鉴 `alibaba/skill-up` 的 `internal/events` 思想，在 [monitoring.py](../src/skill_auditor/monitoring.py) 与 [observer.py](../src/skill_auditor/observer.py) 中为每次动态运行生成 `lifecycle.jsonl`，按严格递增的 `seq`（`1, 2, ...`）记录 `run_started`、`monitor_started`、`execution_start`、`stage_start`、`stage_stop`、`execution_stop`、`monitor_stopped`、`run_finished` 全链路事件，并在 `watch-stop` 时自动校验序号连续性（`sequence_valid`）。

---

## 5. 全量回归测试、本机安装与真实样本复审验证

### 5.1 401 项自动化软件测试全量通过

包含新增的静态规范测试（`test_standards_and_cli_contract.py`）、独立后台监控进程与生命周期流测试（`test_background_monitor.py`）以及规则校准集，全套测试结果为：

- **总计运行**：`401` 项
- **通过（PASS）**：`401` 项
- **失败（FAIL）/ 错误（ERROR）/ 跳过（SKIP）**：`0` / `0` / `0`

### 5.2 本机安装同步与隔离环境自检

通过 [install_skill.py](../scripts/install_skill.py) 将最新构建的便携包同步安装至 `C:/Users/g00053887/.agents/skills/skill-auditor`。在 `python -I -S -B` 完全隔离宿主第三方站点包的条件下，`self-check` 验证通过，支持全部 17 个子命令（`prepare`、`intake`、`watch-start`、`monitor-start`、`monitor-status`、`monitor-stop`、`execution-start`、`execution-stop`、`stage-start`、`stage-stop`、`trace-read`、`script-run`、`watch-status`、`watch-stop`、`complete`、`capture`、`compare`）。

### 5.3 对 `xHR/s004-resume-screening` 的真实复审验证结果

使用新安装的 `skill-auditor` 对 `xHR/s004-resume-screening` 执行完整静态+动态复审（产物位于 `D:/project_local/xHR/skill-audit-s004-20261108/report/report.html`）：

1. **静态确定性格式检查（`F01`–`F08`）**：8 项全部 `PASS`（含目录名一致性 `F04` 与全部脚本 `argparse` 参数契约 `F08`）。
2. **编写规范逐项评审（`A01`–`A08`）**：6 项 `符合规范`，2 项精准识别为 `建议优化`：
   - `A06`（渐进式披露与上下文效率）：识别出 `SKILL.md` 同时展开正常筛选、六部分写法细则、十类配置维护参数与历史禁用参数提醒，与维护说明文档 `reference-maintenance.md` 存在重复，建议入口只保留路由与主干步骤；
   - `A08`（验证闭环与可维护性）：识别出维护说明文档 `reference-maintenance.md` 记录 v0.8.4 为静态修改直接打包、未运行 `self_check.py` 与回归测试，导致 `core.py` 中大写 `PENDING` / 外层 `queued` 的状态守卫缺口未被提前拦截。
3. **动态独立后台监控验证**：
   - 独立监控进程正常拉起、心跳健康，实时增量尾随采集 12 条宿主工具事件，3 次目标 Python 脚本通过 `script-run` 精确计时，总执行耗时 `3285.85 ms`；
   - `lifecycle.jsonl` 共记录 14 条单调递增生命周期事件（`sequence_valid = true`），并在生成的 HTML 报告第 `04` 节与第 `05` 节完整呈现。
