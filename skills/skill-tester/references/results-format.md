# 结果记录与验收门禁

## 可读报告

按任务规模裁剪篇幅，但保留以下信息：

```text
结论：PASS / FAIL / BLOCKED；仅适用于本次范围
范围：目标快照、需求来源、环境、实际/静态/回放、模拟与真实工具边界
需求与场景：ID、依据、硬性/可选、风险、已确认/假设
计划与覆盖：计划版本、用例、重复、已运行、缺失及未覆盖
证据：逐项判定、轨迹/产物/状态位置、观察及未知原因
探索与合理性：发现、反例、可选项失败、约束收益与代价
阻断与诊断：实际缺陷、输入/环境/评测问题、因果假设
补救：最小建议、复测、待人工决定；是否实际修改另行说明
限制：不能从本结果推出的结论、未执行的原生路由或真实集成
```

硬性失败不被平均分抵消。所有关键项都应有独立判定；待人审、未测或缺证据都不通过。

## 可选 JSON 格式

脚本只做数据校验和门禁汇总，不执行、评分或修复 skill，也不打开证据链接。格式通过不证明证据真实或充分，评分者仍须检查原始产物。计划摘要也不能防止有权限的执行者同时改写计划和记录。

使用 UTF-8 JSON，可有 BOM；禁止重复键、`NaN`、无穷值及溢出的数值。所有 ID 在各自作用域内唯一。额外元数据允许保留，不改变判定。

### 计划 `plan.json`

顶层字段：

| 字段 | 内容 |
|---|---|
| `schema_version` | 整数 `1`，不是布尔值 |
| `target` | 非空名称与版本/快照说明 |
| `repeats` | 正整数；每个用例计划执行的次数 |
| `requirements` | 非空需求数组，至少一项硬性要求 |
| `cases` | 非空用例数组 |

需求字段：

| 字段 | 内容 |
|---|---|
| `id`, `text`, `source` | 非空 ID、要求、可追溯出处 |
| `mandatory` | 布尔值；硬性要求为 `true` |
| `severity` | `critical` / `high` / `medium` / `low`；前两者必须为硬性要求 |
| `basis` | `confirmed` / `assumed`；未确认的硬性依据阻断验收 |

用例字段为非空 `id`、`prompt`、`preconditions`，以及：

- `phase`：`requirements` / `exploratory` / `reasonableness` / `regression`。
- `checks`：非空断言数组；每项有 `id`、`requirement_id`、`expectation` 和 `evidence_kind`。
- `evidence_kind`：`artifact` / `trace` / `state` / `document` / `human`。需要多种证据时拆为不同断言。

每项硬性要求至少应在 `requirements` 阶段有一个对应断言。未覆盖的要求不会消失，而是阻断。探索发现的新要求需要确认来源，不能为既有结果事后设定隐藏标准。

### 结果 `results.json`

| 字段 | 内容 |
|---|---|
| `schema_version` | 整数 `1` |
| `plan_sha256` | 计划文件原始字节的 SHA-256 小写摘要，包含 BOM 和空白差异 |
| `synthetic` | 布尔值；教学/模拟观测必须为 `true` |
| `execution_mode` | `static` / `replay` / `live` |
| `environment` | 对象；`model`、`host`、`isolation` 均须存在，值为非空字符串或未知的 `null` |
| `runs` | 数组；每个用例、每次重复有一条记录，允许尚未运行时为空 |

运行字段：

- `case_id` 与 `repeat` 对应计划，重复编号从 `1` 到 `repeats`。
- `status` 为 `completed` / `error` / `timeout` / `blocked` / `not_run`。
- 非 `completed` 运行必须有非空 `reason`，不得静默删掉。
- `checks` 为数组；完成的运行必须对每个断言恰好评分一次，非完成运行可保留部分证据。
- 断言字段：`id`、`passed` 和 `evidence`。`passed` 只能是 `true`、`false`、`null`。
- 已知判定的 `evidence` 有匹配计划的 `kind`、非空 `ref` 和 `observation`。
- 未知判定使用 `kind: "unavailable"`、`ref: null` 和非空 `observation` 说明原因。
- 可选 `duration_seconds` 为有限非负数；`total_tokens` 为有限非负整数。未知值写 `null`，不得估算。

同一案例可有多条硬性断言；必须全部满足，不能只挑一条。`error` 或 `timeout` 运行即使附有部分通过记录，也不能变成执行成功。

## 确定性判定

按以下顺序处理，脚本不计算加权总分：

1. 格式、ID、证据形状、摘要不匹配或完成记录缺断言：`INVALID`，退出码 `2`。
2. 任一硬性断言为 `false`，或任一计划运行 `error` / `timeout`：`FAIL`，退出码 `1`。
3. 否则，缺运行、`blocked` / `not_run`、硬性要求缺覆盖或未知、硬性依据仍是假设：`BLOCKED`，退出码 `2`。
4. 否则硬性门禁为 `PASS`，退出码 `0`。可选失败或未知仍在 `warnings` 与逐项结果中显示，不能宣称“所有测试全过”。

硬性失败优先于其他阻断。缺失的重复试验不会被缩减分母。硬性要求只在探索阶段有证据，不满足“先做已知需求验收”的覆盖要求。

`synthetic`、`replay` 或 `static` 的范围标签必须保留。脚本的 `PASS` 仅针对所提交记录的硬性门禁，永远不是执行授权、独立复核、上线批准或通用安全证明。

## 命令

Python 3.10+，只用标准库。以下以 Windows 路径举例，其他系统使用本机路径语法；不要硬编码用户名。

先冻结计划，再得到摘要：

```text
python "<skill-directory>\scripts\check_results.py" --plan "<workspace>\plan.json" --print-plan-sha256
```

将摘要放入结果，记录实际观察后检查：

```text
python "<skill-directory>\scripts\check_results.py" --plan "<workspace>\plan.json" --results "<workspace>\results.json"
```

脚本向标准输出写 JSON，不覆盖文件，不读取 `evidence.ref`，不启动网络或进程。无效输入给出明确诊断，不能作为空的成功结果。

包内 `examples\plan.json` 和三个 `results-*.json` 是合成回放：

- `results-pass.json`：硬性记录全部通过，可选项失败仍有警告。
- `results-fail.json`：硬性断言失败，即使其他项通过也阻断。
- `results-unverified.json`：关键外部状态未知，不能宣称通过。

## 包自测与后续行为评测

```text
python -B -m unittest discover -s "<skill-directory>\tests" -v
```

自测覆盖记录校验、门禁、防遗漏及包内引用，不执行目标 skill。`evals\behavior-cases.json` 是行为评测用例，不是结果文件；在真正执行前保持 `not_executed`。未来运行需要按这些任务冻结独立计划，另存观察、基线与证据，不能把用例中的预期填成实际成绩。
