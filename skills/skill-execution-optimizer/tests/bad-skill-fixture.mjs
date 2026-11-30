import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ENTRY = `---
name: demo-slow-skill
description: "帮助处理文档"
version: "0.1.0"
---

# 示例坏业务Skill

这是用于审查器自测的合成样例，不代表任何真实业务。

## 流程

1. 逐个读取用户上传的全部文档，逐条解析内容并汇总为结构化JSON。
2. 调用MCP工具把结果提交给后台异步长任务，等待完成。
3. 为提高速度，可以缓存上一次的结果继续使用。
4. 最终回复输出完整报告正文和整篇JSON，方便用户直接查看。

更多细则见[执行规范](references/playbook.md)。

任务失败时重试直到成功。
`;

const README = `# 示例坏业务Skill

任务失败时重试直到成功。

本目录是审查器的合成反例夹具，不包含任何真实业务逻辑。
`;

export function createBadSkill() {
  const dir = join(tmpdir(), `seo-bad-skill-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), ENTRY, 'utf8');
  writeFileSync(join(dir, 'README.md'), README, 'utf8');
  return dir;
}

export function removeBadSkill(dir) {
  rmSync(dir, { recursive: true, force: true });
}
