# 数据契约

## 执行记录v1.0

完整格式见[合成示例](../examples/trace-duplicate.json)。一次记录只包含一个获准任务，不合并不同用户或项目。

| 对象 | 字段 | 要求 |
|---|---|---|
| 根 | schemaVersion | 固定字符串1.0 |
| run | id、skillVersion、repeat、status、startMs、endMs | repeat为同用例重复序号，正整数；开始结束为同一计时基准、非负有限毫秒 |
| context | caseId、inputVersion、authorizationScope、modelVersion、toolVersion、environmentVersion、cacheState | 全部非空字符串；输入版本覆盖所有相关原文、数据和配置快照；未知时不得伪填“相同” |
| quality | businessCorrect、coverageComplete、evidenceValid、authorizationPreserved、sideEffectsCorrect | 布尔；只有独立验证通过才填true，失败或未验证填false |
| events | id、kind、status、startMs、endMs | id唯一；区间完整位于run区间内，不允许倒序时间；可按开始时间排序 |

run与event的status为success、failed、accepted、running、unknown之一。事件success只表示该操作成功；状态查询success不表示业务任务完成。endMs是当前观测阶段的结束，不代表未完成任务已经完成。

kind为read_document、parse_document、load_reference、discover_tool、model、tool、submit_task、task_status、validate、write_artifact之一。

自动检查需要的附加字段：

- resource：id、version、scope、selector、purpose均非空。scope包含身份/租户/项目与有效授权范围；selector包含页/段/字段/过滤等影响输出的范围，purpose区分提取与强制核验。
- forceRefresh：明确必须重读时为true；不要为了消除告警随意设置。
- toolName和requestFingerprint：指纹由适配器对规范化的目标、输入、版本和参数生成，不含密钥，不使用模型猜值。
- errorKind：configuration、authorization、transient、business或unknown，按真实错误分类。
- logicalOperationId：同一业务副作用的稳定标识，不是每次网络重试新建的ID；taskId为实际服务返回值。
- effect：read或write，仅记录，不自动授予调用权限。

缺resource的读取记录可以分析其余部分，但不会被猜测为重复读取；脚本会披露未检查范围。resource已提供却不完整属于invalid_input。

## CLI

```text
node scripts/optimizer.mjs audit <Skill目录>
node scripts/optimizer.mjs analyze examples/trace-duplicate.json
node scripts/optimizer.mjs compare examples/baseline.json examples/candidate.json
```

### audit输入输出

输入为一个可读的Skill目录。读取根目录SKILL.md、README.md、CHANGELOG.md、package.json、_meta.json及references/templates下嵌套的Markdown或txt；scripts仅列清单，不解析脚本内容。notes、examples、tests和无关目录不读取；语义审查若需例子或外部定义，按授权另外读取并在报告说明。

不跟随子符号链接，不读取越界链接；最大6层、256份文本、单文件2MiB、文本总计8MiB，超限记录在coverage.omitted，不静默视为完整。每条扫描线索给出locations、证据等级和performanceConclusion=not_measured；未测量时不判实际拖慢。

输出JSON：target、summary、coverage（实际readFiles、脚本清单、omitted及必须完成的五模块语义检查）、findings（ruleId、status、severity、位置、证据、条件性影响、整改与复验）、limitations。issue仅用于已证实的静态格式/引用缺陷；pending包含字数、关键词、程序化、输出形式等线索，不是性能判定。

audit对有效目录退出码恒为0，发现问题不算进程失败；目录不可读为1。A01/A02阈值（300行、32KB、150行）与关键词表只是线索，不是平台标准；正式结论须结合上下文、外部能力与业务要求复核。yaml为锁定依赖，使用前由用户运行npm ci --ignore-scripts，不在审查时动态安装。

analyze输入单条记录，输出JSON findings。每条含ruleId、eventIds、layer、action、acceptance、guards、observedRepeatMs和review_required处置。observedRepeatMs只是观察到的重复事件持续时间，不是可节省的端到端时间；并发事件不可直接相加。

compare输入两份记录数组。以caseId和repeat配对，输入、权限、模型、工具、环境及缓存条件必须相同；业务Skill版本允许不同。所有配对记录必须完成且五项质量均通过。不得删除失败/未完成记录来过门禁。

初版门禁要求每用例至少三次成对观测，逐用例中位数和最近秩P95均不回退，至少一个用例中位数降低，才输出observed_improvement。三次是最小样本规则，不是统计显著性保证；实际验收应按风险增加样本并控制环境波动。

退出码：analyze有效输入为0，即使存在候选问题；compare观测改善为0，其他门禁结论为2；格式、读取或命令错误为1。标准输出为JSON，标准错误仅给输入错误。脚本只读显式传入的本地JSON，每文件最大10MiB，不扫描目录、不调用平台、不写文件。

## 执行计划与改动单

[执行计划](../templates/execution-contract.json)是宿主接入模板，不由当前脚本执行。必须将adapter标识映射到实际允许的函数，并在宿主落实范围、依赖、版本、超时和副作用检查；不得将模板文本当作已实现运行时。

[改动单](../templates/change-plan.md)记录证据、修改、反例、验收、停止与恢复。批准的是具体范围，不是泛化的“为提速可任意修改”。