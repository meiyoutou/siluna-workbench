# 业务Skill速率与规范审查

版本：0.2.1。技能标识：skill-execution-optimizer。

输入一个现有业务Skill目录，输出规范化与速率设计问题的审查报告；也可用于新建Skill自查。它是审查工具，不是替业务执行的智能体，也不是运行时插件。

## 已实现

- 主模式：智能体按五模块清单直接审查业务Skill与必要依赖，不要求执行记录。脚本辅助提供N01-N03、A01-A10格式/引用检查与启发式线索，不替代语义审查。
- 执行记录分析（可选）：重复读取、确定性失败重试、未查原状态重提交的候选检查，以及同口径质量门禁比较。
- 辅助脚本需要Node.js 20及以上及锁定的yaml依赖，使用者准备环境时安装一次；审查本身只读、不联网、不修改被审对象。

## 使用

```text
npm ci --ignore-scripts
node scripts/optimizer.mjs audit <业务Skill目录>
node scripts/optimizer.mjs analyze examples/trace-duplicate.json
node scripts/optimizer.mjs compare examples/baseline.json examples/candidate.json
node --test tests/optimizer.test.mjs tests/cli.test.mjs tests/audit.test.mjs
```

已对真实业务Skill（xcrm-tender-extract）运行只读辅助检查；输出可消费，但没有出现关键词不能证明实际缺少校验，更不证明实际慢。是否存在设计问题须读相关规则与实现核实。examples/为合成记录，反例由测试在临时目录生成，不是提速证据。

## 不提供

- 不运行被审Skill，不自动修复，不修改业务对象与权限。
- 不提供通用任务调度器、跨用户缓存、幂等存储、自动回滚或断点续跑。
- 无发现问题不等于业务一定快或合规；静态审查不代替运行验收。

从[技能入口](SKILL.md)使用，以[五模块清单](references/review-checklist.md)完成评审，按[报告模板](templates/review-report.md)交付；从[工程规则](references/rules.md)了解脚本范围，从[测试说明](tests/README.md)核对边界。