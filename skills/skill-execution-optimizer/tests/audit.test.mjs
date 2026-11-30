import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { auditSkill } from '../scripts/optimizer.mjs';
import { createBadSkill, removeBadSkill } from './bad-skill-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function ruleIds(report) {
  return report.findings.map((finding) => finding.ruleId);
}

test('audit flags a deliberately bad skill fixture with normalization and rate issues', () => {
  const dir = createBadSkill();
  try {
    const report = auditSkill(dir);
    const ids = ruleIds(report);
    for (const expected of ['N02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10']) {
      assert.ok(ids.includes(expected), `expected ${expected} in ${ids.join(',')}`);
    }
    assert.ok(report.summary.errors >= 1, 'broken reference should be an error');
    assert.equal(report.target.skillName, 'demo-slow-skill');
    const a07 = report.findings.find((finding) => finding.ruleId === 'A07');
    assert.match(a07.fix, /任务标识/);
  } finally {
    removeBadSkill(dir);
  }
});

test('audit of this package passes normalization gates without errors', () => {
  const report = auditSkill(root);
  assert.equal(report.findings.filter((finding) => finding.severity === 'error').length, 0, JSON.stringify(report.findings, null, 2));
  assert.ok(!ruleIds(report).includes('N01'));
  assert.ok(!ruleIds(report).includes('N03'));
  assert.ok(!ruleIds(report).includes('A10'));
});

test('audit result carries review semantics rather than runtime proof', () => {
  const report = auditSkill(root);
  assert.ok(report.limitations.some((entry) => entry.includes('cannot prove runtime')));
  for (const finding of report.findings) {
    assert.ok(finding.whySlow && finding.fix && finding.verify, `finding ${finding.ruleId} must stay actionable`);
  }
});

test('audit rejects a non-directory target without touching business systems', () => {
  assert.throws(() => auditSkill(new URL('../SKILL.md', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), /directory/);
});

test('audit is exposed through the CLI', () => {
  const dir = createBadSkill();
  try {
    const result = spawnSync(process.execPath, ['scripts/optimizer.mjs', 'audit', dir], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.mode, 'audit');
    assert.ok(output.summary.rulesFired >= 8);
  } finally {
    removeBadSkill(dir);
  }
});

function withSkill(entryText, extraFiles, check) {
  const directory = mkdtempSync(join(tmpdir(), 'seo-audit-'));
  try {
    writeFileSync(join(directory, 'SKILL.md'), entryText, 'utf8');
    for (const [filePath, content] of Object.entries(extraFiles)) {
      const target = join(directory, filePath);
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, content, 'utf8');
    }
    check(auditSkill(directory));
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

const validHeader = '---\nname: example-skill\ndescription: "按照用户需求解释业务概念，适用于业务术语答疑，不处理文档批量转换、平台配置修改或任何正式提交。"\nversion: "0.2.1"\n---\n';

test('A06 handles English input checks while retaining missing or negated cases', () => {
  for (const instruction of [
    'Check the provided inputs before execution.',
    'Input parameters must be validated before processing.',
    '执行前检查用户输入和授权范围。',
  ]) {
    withSkill(`${validHeader}${instruction}\n`, {}, (report) => {
      assert.ok(!ruleIds(report).includes('A06'), instruction);
    });
  }
  for (const instruction of [
    'Process the request and produce a report.',
    'Do not validate user inputs.',
  ]) {
    withSkill(`${validHeader}${instruction}\n`, {}, (report) => {
      const finding = report.findings.find((item) => item.ruleId === 'A06');
      assert.equal(finding?.status, 'pending', instruction);
      assert.equal(finding?.performanceConclusion, 'not_measured');
    });
  }
});

test('audit parses folded YAML and rejects unclosed quotes', () => {
  withSkill('---\nname: example-skill\ndescription: >-\n  Explain the user request using verified context and clarify business questions.\n  Do not perform platform writes, identity changes or unapproved submissions.\nversion: "0.2.1"\n---\n', {}, (report) => {
    assert.ok(!ruleIds(report).includes('N01'));
    assert.ok(!ruleIds(report).includes('N02'));
  });
  withSkill('---\nname: example-skill\ndescription: "This quote is deliberately unclosed and contains sufficiently many words to avoid a simple length check\n---\n', {}, (report) => {
    assert.ok(report.findings.some((finding) => finding.ruleId === 'N01' && finding.status === 'issue'));
  });
});

test('semantic interpretation without a script is not a confirmed defect', () => {
  withSkill(`${validHeader}解析用户需求并给出个性化建议。\n`, {}, (report) => {
    const hint = report.findings.find((finding) => finding.ruleId === 'A03');
    assert.equal(hint.status, 'pending');
    assert.equal(hint.performanceConclusion, 'not_measured');
  });
});

test('unrelated scripts do not prove that the claimed processing has an implementation', () => {
  withSkill(`${validHeader}批量转换数据并生成报告。\n`, { 'scripts/unrelated.mjs': 'export const unrelated = true;\n' }, (report) => {
    assert.equal(report.findings.find((finding) => finding.ruleId === 'A03').status, 'pending');
    assert.deepEqual(report.coverage.scriptInventory, ['scripts/unrelated.mjs']);
  });
});

test('nested reference and txt instructions are included while unrelated notes are not read', () => {
  withSkill(validHeader, {
    'references/nested/task.txt': '异步后台任务超时后重新开始。\n',
    'notes/private.md': '[not-authorized](missing.md)\n',
    'examples/bad.md': '[fixture](missing.md)\n',
  }, (report) => {
    assert.ok(ruleIds(report).includes('A07'));
    assert.ok(report.findings.find((finding) => finding.ruleId === 'A07').locations.some((location) => location.path === 'references/nested/task.txt'));
    assert.ok(report.coverage.readFiles.includes('references/nested/task.txt'));
    assert.ok(!report.coverage.readFiles.some((path) => path.startsWith('notes/') || path.startsWith('examples/')));
    assert.ok(!ruleIds(report).includes('A10'));
  });
});

test('links outside the selected skill are reported as unverified, not opened or declared missing', () => {
  withSkill(`${validHeader}[external reference](../unprovided-skill/rules.md)\n`, {}, (report) => {
    const hint = report.findings.find((finding) => finding.ruleId === 'A10');
    assert.equal(hint.status, 'pending');
    assert.match(hint.evidence, /outside_scope/);
  });
});

test('malformed URI encoding becomes a localized finding rather than aborting the audit', () => {
  withSkill(`${validHeader}[invalid](references/%ZZ.md)\n`, {}, (report) => {
    assert.ok(report.findings.some((finding) => finding.ruleId === 'A10' && finding.severity === 'error'));
  });
});

test('full natural language output is a review question, never a mandatory manifest requirement', () => {
  withSkill(`${validHeader}最终回复输出完整报告正文。\n`, {}, (report) => {
    const hint = report.findings.find((finding) => finding.ruleId === 'A04');
    assert.equal(hint.status, 'pending');
    assert.match(hint.fix, /不强制manifest/);
  });
});

test('audit supplies review coverage and never labels static findings as measured latency', () => {
  const report = auditSkill(root);
  assert.equal(report.coverage.semanticReviewRequired.length, 5);
  for (const finding of report.findings) {
    assert.equal(finding.performanceConclusion, 'not_measured');
    assert.ok(finding.locations.length > 0);
  }
});
