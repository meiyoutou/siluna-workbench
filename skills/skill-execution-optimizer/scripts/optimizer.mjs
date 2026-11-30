import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDocument } from 'yaml';

const VERSION = '0.2.1';
const CONTEXT_FIELDS = ['caseId', 'inputVersion', 'authorizationScope', 'modelVersion', 'toolVersion', 'environmentVersion', 'cacheState'];
const QUALITY_FIELDS = ['businessCorrect', 'coverageComplete', 'evidenceValid', 'authorizationPreserved', 'sideEffectsCorrect'];
const KINDS = new Set(['read_document', 'parse_document', 'load_reference', 'discover_tool', 'model', 'tool', 'submit_task', 'task_status', 'validate', 'write_artifact']);
const STATUSES = new Set(['success', 'failed', 'accepted', 'running', 'unknown']);
const RESOURCE_FIELDS = ['id', 'version', 'scope', 'selector', 'purpose'];

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(value, label) {
  requireValue(typeof value === 'string' && value.trim().length > 0, `${label} must be a non-empty string`);
}

function requireNumber(value, label) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0, `${label} must be a finite non-negative number`);
}

export function validateTrace(trace) {
  requireValue(isRecord(trace) && trace.schemaVersion === '1.0', 'Expected trace schemaVersion 1.0');
  requireValue(isRecord(trace.run), 'run is required');
  requireString(trace.run.id, 'run.id');
  requireString(trace.run.skillVersion, 'run.skillVersion');
  requireValue(STATUSES.has(trace.run.status), 'Invalid run.status');
  requireNumber(trace.run.startMs, 'run.startMs');
  requireNumber(trace.run.endMs, 'run.endMs');
  requireValue(trace.run.endMs >= trace.run.startMs, 'run.endMs precedes run.startMs');
  requireValue(Number.isInteger(trace.run.repeat) && trace.run.repeat > 0, 'run.repeat must be a positive integer');
  requireValue(isRecord(trace.context), 'context is required');
  for (const field of CONTEXT_FIELDS) requireString(trace.context[field], `context.${field}`);
  requireValue(isRecord(trace.quality), 'quality is required');
  for (const field of QUALITY_FIELDS) requireValue(typeof trace.quality[field] === 'boolean', `quality.${field} must be boolean`);
  requireValue(Array.isArray(trace.events) && trace.events.length > 0, 'events must be a non-empty array');
  const eventIds = new Set();
  for (const event of trace.events) {
    requireValue(isRecord(event), 'Each event must be an object');
    requireString(event.id, 'event.id');
    requireValue(!eventIds.has(event.id), 'Duplicate event.id');
    eventIds.add(event.id);
    requireValue(KINDS.has(event.kind), 'Invalid event.kind');
    requireValue(STATUSES.has(event.status), 'Invalid event.status');
    requireNumber(event.startMs, 'event.startMs');
    requireNumber(event.endMs, 'event.endMs');
    requireValue(event.endMs >= event.startMs && event.startMs >= trace.run.startMs && event.endMs <= trace.run.endMs, 'Event interval is outside the run or reversed');
    if (event.resource !== undefined) {
      requireValue(isRecord(event.resource), 'event.resource must be an object');
      for (const field of RESOURCE_FIELDS) requireString(event.resource[field], `resource.${field}`);
    }
    for (const field of ['toolName', 'requestFingerprint', 'logicalOperationId', 'taskId']) {
      if (event[field] !== undefined) requireString(event[field], `event.${field}`);
    }
    if (event.forceRefresh !== undefined) requireValue(typeof event.forceRefresh === 'boolean', 'forceRefresh must be boolean');
    if (event.effect !== undefined) requireValue(['read', 'write'].includes(event.effect), 'Invalid effect');
    if (event.errorKind !== undefined) requireValue(['configuration', 'authorization', 'transient', 'business', 'unknown'].includes(event.errorKind), 'Invalid errorKind');
  }
  return trace;
}

function resourceKey(event) {
  if (!event.resource) return null;
  return JSON.stringify([event.kind, ...RESOURCE_FIELDS.map((field) => event.resource[field])]);
}

function finding(ruleId, eventIds, layer, action, acceptance, guards, observedRepeatMs = null) {
  return { ruleId, eventIds, layer, action, acceptance, guards, observedRepeatMs, disposition: 'review_required' };
}

export function analyzeTrace(input) {
  const trace = validateTrace(input);
  const events = trace.events.map((event, index) => ({ ...event, originalIndex: index })).sort((left, right) => left.startMs - right.startMs || left.originalIndex - right.originalIndex);
  const reads = new Map();
  const failures = new Map();
  const submissions = new Map();
  const findings = [];
  const limitations = new Set(['No business calls or file changes were performed.', 'Findings are candidates, not proven removable operations or measured time savings.', 'Reported quality and fingerprints must be produced by trusted adapters and business tests.']);
  for (const [index, event] of events.entries()) {
    if (['read_document', 'parse_document', 'load_reference', 'discover_tool'].includes(event.kind)) {
      const key = resourceKey(event);
      if (!key) limitations.add('Some read/discovery events lack versioned resource keys and were not checked for duplication.');
      const previous = key && (reads.get(key) ?? []).findLast((candidate) => candidate.endMs <= event.startMs);
      if (previous && previous.endMs <= event.startMs && event.status === 'success' && !event.forceRefresh) {
        findings.push(finding('R01', [previous.id, event.id], 'business-skill/resource-adapter', 'Reuse the successful versioned result or explain why this read must be repeated.', 'Repeat the same complete task; confirm unchanged coverage and source locations, then count reads/parses.', ['Preserve required freshness checks and mandatory source reads.', 'Do not reuse across identities, resource scopes, versions or different selectors.'], event.endMs - event.startMs));
      }
      if (key && event.status === 'success') reads.set(key, [...(reads.get(key) ?? []), event]);
    }
    if (event.kind === 'tool' && event.toolName && event.requestFingerprint && event.resource) {
      const key = JSON.stringify([event.toolName, event.requestFingerprint, event.resource.scope]);
      const previous = failures.get(key);
      if (previous && event.status === 'failed' && event.errorKind === previous.errorKind && ['configuration', 'authorization'].includes(event.errorKind) && previous.endMs <= event.startMs) {
        findings.push(finding('R02', [previous.id, event.id], 'input-adapter/preflight', 'Construct and validate arguments before the call; stop authorization failures instead of replaying unchanged input.', 'A malformed fixture is rejected before the remote adapter; a corrected valid fixture executes normally.', ['Never guess identifiers or remove business constraints to pass validation.', 'Authorization changes require the actual authorization path, not another identity.'], event.endMs - event.startMs));
      }
      if (event.status === 'failed') failures.set(key, event);
      else failures.delete(key);
    }
    if (event.kind === 'submit_task' && event.logicalOperationId) {
      const previous = submissions.get(event.logicalOperationId);
      let checkedOriginal = false;
      if (previous && ['accepted', 'running', 'unknown'].includes(previous.event.status)) {
        checkedOriginal = events.slice(previous.index + 1, index).some((candidate) => candidate.kind === 'task_status' && candidate.logicalOperationId === event.logicalOperationId && candidate.status === 'success' && candidate.endMs <= event.startMs && (!previous.event.taskId || candidate.taskId === previous.event.taskId));
        if (!checkedOriginal) {
          findings.push(finding('R03', [previous.event.id, event.id], 'host/task-state-adapter', 'Persist the original operation/task identity and resolve its state before another submission.', 'A simulated lost acknowledgement does not cause a second business submission; unresolved state stops dependent work.', ['A successful status request does not itself mean business completion.', 'No exactly-once, idempotency or cancellation guarantee is inferred from this trace.']));
        }
      }
      if (!previous || checkedOriginal) {
        if (['accepted', 'running', 'unknown'].includes(event.status)) submissions.set(event.logicalOperationId, { event, index });
        else submissions.delete(event.logicalOperationId);
      }
    }
  }
  const count = (kind) => events.filter((event) => event.kind === kind).length;
  return {
    schemaVersion: '1.0',
    skillVersion: VERSION,
    runId: trace.run.id,
    status: findings.length ? 'review_required' : 'no_automatic_findings',
    metrics: { wallMs: trace.run.endMs - trace.run.startMs, modelCalls: count('model'), toolCalls: count('tool'), submissions: count('submit_task'), reads: count('read_document') + count('parse_document') + count('load_reference') + count('discover_tool') },
    findings,
    limitations: [...limitations],
  };
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const center = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
}

function p95(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

export function compareRuns(baseline, candidate) {
  requireValue(Array.isArray(baseline) && Array.isArray(candidate) && baseline.length > 0 && candidate.length > 0, 'Comparison inputs must be non-empty trace arrays');
  for (const trace of [...baseline, ...candidate]) validateTrace(trace);
  const result = { schemaVersion: '1.0', status: 'not_comparable', reasons: [], cases: [], limitations: ['This is an observed-sample gate, not a production speedup or statistical significance claim.', 'Quality booleans require independent evidence; the comparison does not inspect business artifacts.'] };
  const indexRuns = (runs) => {
    const indexed = new Map();
    for (const trace of runs) {
      const key = JSON.stringify([trace.context.caseId, trace.run.repeat]);
      requireValue(!indexed.has(key), 'Duplicate caseId/repeat pair');
      indexed.set(key, trace);
    }
    return indexed;
  };
  const baselineIndex = indexRuns(baseline);
  const candidateIndex = indexRuns(candidate);
  if (baselineIndex.size !== candidateIndex.size || [...baselineIndex.keys()].some((key) => !candidateIndex.has(key))) {
    result.reasons.push('Case/repeat sets differ; failed or unfinished cases must not be dropped.');
    return result;
  }
  for (const [key, before] of baselineIndex) {
    const after = candidateIndex.get(key);
    if (CONTEXT_FIELDS.some((field) => before.context[field] !== after.context[field])) {
      result.reasons.push('Input, permission, model/tool/environment or cache conditions differ.');
      return result;
    }
  }
  if ([...baseline, ...candidate].some((trace) => trace.run.status !== 'success' || QUALITY_FIELDS.some((field) => trace.quality[field] !== true))) {
    result.status = 'quality_blocked';
    result.reasons.push('All paired fixture runs must meet completion, quality, coverage, evidence, authorization and side-effect requirements.');
    return result;
  }
  const caseIds = [...new Set(baseline.map((trace) => trace.context.caseId))].sort();
  for (const caseId of caseIds) {
    const before = baseline.filter((trace) => trace.context.caseId === caseId).map((trace) => trace.run.endMs - trace.run.startMs);
    const after = candidate.filter((trace) => trace.context.caseId === caseId).map((trace) => trace.run.endMs - trace.run.startMs);
    if (before.length < 3) {
      result.status = 'insufficient_samples';
      result.reasons.push('At least three paired repeats per case are required by the initial sample gate.');
      return result;
    }
    result.cases.push({ caseId, samples: before.length, baselineMedianMs: median(before), candidateMedianMs: median(after), baselineP95Ms: p95(before), candidateP95Ms: p95(after) });
  }
  const regression = result.cases.some((entry) => entry.candidateMedianMs > entry.baselineMedianMs || entry.candidateP95Ms > entry.baselineP95Ms);
  const improvement = result.cases.some((entry) => entry.candidateMedianMs < entry.baselineMedianMs);
  result.status = regression ? 'regression' : improvement ? 'observed_improvement' : 'no_improvement';
  return result;
}

function readJson(filePath) {
  requireValue(statSync(filePath).size <= 10 * 1024 * 1024, 'Input exceeds the 10 MiB local analysis limit');
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

const AUDIT_ENTRY_MAX_LINES = 300;
const AUDIT_DISCLOSURE_MIN_LINES = 150;
const AUDIT_ENTRY_MAX_BYTES = 32 * 1024;
const AUDIT_ROOT_FILES = new Set(['SKILL.md', 'README.md', 'CHANGELOG.md', 'package.json', '_meta.json']);
const AUDIT_REFERENCE_TEXT = /^(references|templates)\/.+\.(md|txt)$/i;
const SCRIPT_EXTENSIONS = new Set(['.mjs', '.cjs', '.js', '.py', '.ps1', '.sh']);

function listAuditFiles(root) {
  const files = [];
  const scriptPaths = [];
  const omitted = [];
  let totalBytes = 0;
  const walk = (dir, depth) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const full = join(dir, entry.name);
      const localPath = relative(root, full).replace(/\\/g, '/');
      if (entry.isSymbolicLink()) {
        omitted.push({ path: localPath, reason: 'symbolic_link_not_followed' });
        continue;
      }
      if (entry.isDirectory()) {
        if (depth === 0 && !['references', 'templates', 'scripts'].includes(entry.name)) continue;
        if (depth >= 6) omitted.push({ path: localPath, reason: 'depth_limit' });
        else walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      if (localPath.startsWith('scripts/')) {
        if (SCRIPT_EXTENSIONS.has(extname(entry.name).toLowerCase())) scriptPaths.push(localPath);
        continue;
      }
      if (!AUDIT_ROOT_FILES.has(localPath) && !AUDIT_REFERENCE_TEXT.test(localPath)) continue;
      const size = statSync(full).size;
      if (size > 2 * 1024 * 1024 || totalBytes + size > 8 * 1024 * 1024 || files.length >= 256) {
        omitted.push({ path: localPath, reason: 'analysis_size_limit' });
        continue;
      }
      totalBytes += size;
      files.push({ full, relative: localPath });
    }
  };
  walk(root, 0);
  return { files, scriptPaths, omitted };
}

function parseFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  const document = parseDocument(match[1], { strict: true, uniqueKeys: true });
  if (document.errors.length) throw new Error('Invalid front matter YAML');
  const fields = document.toJS({ maxAliasCount: 50 });
  if (!isRecord(fields)) throw new Error('Front matter must be a YAML mapping');
  return fields;
}

function auditFinding(ruleId, status, path, evidence, whySlow, fix, verify, severity = 'warn') {
  return { ruleId, status, severity, path, evidence, evidenceLevel: status === 'issue' ? 'confirmed_static' : 'heuristic_candidate', performanceConclusion: 'not_measured', whySlow, fix, verify };
}

function localReferenceState(root, absolutePath) {
  const localPath = relative(root, absolutePath);
  if (localPath === '..' || localPath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(localPath)) return 'outside_scope';
  let current = root;
  for (const part of localPath.split(/[\\/]/).filter(Boolean)) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return 'missing';
    if (info.isSymbolicLink()) return 'symbolic_link_not_followed';
  }
  return 'exists';
}

export function auditSkill(skillDir) {
  requireValue(statSync(resolve(skillDir), { throwIfNoEntry: false })?.isDirectory(), 'Audit target must be a readable skill directory');
  const root = realpathSync(resolve(skillDir));
  const { files, scriptPaths, omitted } = listAuditFiles(root);
  const texts = new Map(files.map((file) => [file.relative, readFileSync(file.full, 'utf8').replace(/^\uFEFF/, '')]));
  const entry = texts.get('SKILL.md');
  const findings = [];
  const limitations = ['Static review does not execute the target skill and cannot prove runtime behavior or actual latency.', 'Keyword-based checks mark candidates for review; missing words, scripts or an explicit manifest do not prove a design defect.', 'Script files are inventoried, not interpreted; external tools and workflow checks require semantic review.', 'Only the root entry/metadata and references/templates text are read; scripts are listed, while notes, examples and tests are not read.'];
  const coverage = { readFiles: files.map((file) => file.relative), scriptInventory: scriptPaths, omitted, semanticReviewRequired: ['routing_and_scope', 'context_and_loading', 'planning_and_collaboration', 'tools_data_and_output', 'retry_state_and_acceptance'] };
  const metadata = {};
  for (const name of ['package.json', '_meta.json']) {
    if (texts.has(name)) {
      try { metadata[name] = JSON.parse(texts.get(name)); } catch { findings.push(auditFinding('N03', 'issue', name, `${name} is not valid JSON`, '版本信息无法核对，升级和排错时容易拿错包', '修复JSON并与其他元数据保持一致', '重新运行audit，版本字段一致', 'error')); }
    }
  }
  if (!entry) {
    const unavailable = omitted.some((item) => item.path === 'SKILL.md');
    findings.push(auditFinding('N01', unavailable ? 'pending' : 'issue', 'SKILL.md', unavailable ? 'SKILL.md was not read; see coverage.omitted' : 'SKILL.md missing', '主入口不可核实时无法确定职责与流程', unavailable ? '确认读取范围与限制后再检查' : '补齐带front matter的SKILL.md', '入口可读取且元数据合法', unavailable ? 'warn' : 'error'));
    return { schemaVersion: '1.0', skillVersion: VERSION, mode: 'audit', target: { dir: root }, summary: summarize(findings), coverage, findings, limitations };
  }
  let frontmatter = null;
  let yamlError = false;
  try { frontmatter = parseFrontmatter(entry); } catch { yamlError = true; }
  if (yamlError || !frontmatter || typeof frontmatter.name !== 'string' || !frontmatter.name.trim() || typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) {
    findings.push(auditFinding('N01', 'issue', 'SKILL.md', yamlError ? 'front matter is not valid YAML mapping' : 'front matter缺少有效的name或description字符串', '入口元数据不合法可能导致技能无法被宿主加载', '修复YAML并补齐name与description', '使用实际YAML解析器验证，核对宿主要求', 'error'));
  } else if ((frontmatter.description ?? '').length < 40) {
    findings.push(auditFinding('N02', 'pending', 'SKILL.md', 'description较短，需要结合正文判断边界是否明确', '描述边界不清可能增加误触发风险，但字数不能证明实际误触发', '核对职责与触发条件，确有缺项时再补充', '用应触发和不应触发用例确认，不按字数判定业务缺陷'));
  }
  const versions = new Set();
  if (frontmatter?.version) versions.add(frontmatter.version);
  for (const data of Object.values(metadata)) if (data && typeof data.version === 'string') versions.add(data.version);
  if (versions.size > 1) {
    findings.push(auditFinding('N03', 'issue', 'metadata', `版本不一致：${[...versions].join(' / ')}`, '版本分叉会让使用者和回归测试引用不同规则', '统一SKILL.md与各元数据版本', '重新运行audit，N03通过', 'error'));
  }
  const entryLines = entry.split(/\r?\n/).length;
  const entryBytes = Buffer.byteLength(entry, 'utf8');
  if (entryLines > AUDIT_ENTRY_MAX_LINES || entryBytes > AUDIT_ENTRY_MAX_BYTES) {
    findings.push(auditFinding('A01', 'pending', 'SKILL.md', `主入口${entryLines}行/${entryBytes}字节，超过启发式阈值`, '是否增加加载成本取决于实际宿主加载方式，需要确认而非按长度定错', '检查是否可拆低频内容，保留必要限制与验收', '比较实际加载范围与业务覆盖，不仅比较字数'));
  }
  const hasReferences = files.some((file) => AUDIT_REFERENCE_TEXT.test(file.relative));
  if (entryLines > AUDIT_DISCLOSURE_MIN_LINES && !hasReferences) {
    findings.push(auditFinding('A02', 'pending', 'SKILL.md', '内容较长，未在已读范围中发现references/templates文本', '可能缺少按需供给方式，外部资料或宿主加载能力仍需核实', '确有低频内容时按场景引用，不为分层而增加文件', '确认实际分支与加载行为，必要规则始终可达'));
  }
  const instructionText = [entry.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, ''), ...[...texts].filter(([path]) => AUDIT_REFERENCE_TEXT.test(path)).map(([, text]) => text)].join('\n');
  if (/(逐个|逐条|遍历|批量|汇总|解析|转换为|生成.{0,8}(报告|表格|JSON))/i.test(instructionText)) {
    findings.push(auditFinding('A03', 'pending', 'SKILL.md', `出现批量或解析等处理线索；仅列出${scriptPaths.length}个脚本，未判断实现映射`, '此类工作可能由模型、宿主或外部工具承担，需确认是否有重复的确定性处理', '核对具体步骤与实际能力，只有可靠程序能覆盖时才建议程序化', '需求理解等语义判断不因没有脚本判缺陷；无关脚本也不能视为已实现'));
  }
  if (/最终回复[\s\S]{0,24}(完整|全文|整篇|逐字)|输出(完整|整篇)(报告|正文|JSON)/.test(instructionText) && !/(manifest|产物|文件)/.test(instructionText)) {
    findings.push(auditFinding('A04', 'pending', 'SKILL.md', '出现完整内容回复要求，需核对交付形式是否必要', '输出规模可能影响生成或传输耗时，但自然语言完整回复可能正是业务要求', '仅在用户和下游允许时采用文件或结构化交付，不强制manifest', '保留明确的交付要求，核对产物或回复内容的完整性'));
  }
  if (/(MCP|工具调用|调用工具|调用.{0,6}工具)/.test(instructionText) && !/(必填参数|参数契约|输入输出|schema)/i.test(instructionText)) {
    findings.push(auditFinding('A05', 'pending', 'SKILL.md', '提到工具/MCP调用，但未见参数契约说明', '契约不清会让模型靠报错学习参数，产生试错往返', '写明工具名、必填参数、输入输出与失败处理，与实际定义保持一致', '用合法与缺参样例各验证一次'));
  }
  const englishInputCheck = instructionText.split(/\r?\n/).some((line) =>
    !/\b(?:not|never|don't|cannot|can't|without)\b/i.test(line) &&
    /\b(?:check(?:s|ed|ing)?|validat(?:e|es|ed|ing|ion)|verif(?:y|ies|ied|ying))\b[^\r\n]{0,80}\b(?:inputs?|parameters?|arguments?)\b|\b(?:inputs?|parameters?|arguments?)\b[^\r\n]{0,80}\b(?:check(?:s|ed|ing)?|validat(?:e|es|ed|ing|ion)|verif(?:y|ies|ied|ying))\b/i.test(line)
  );
  if (!englishInputCheck && !/((校验|验证|检查).{0,12}(输入|材料|参数|来源)|(输入|材料|参数|来源).{0,12}(校验|验证|检查))/.test(instructionText)) {
    findings.push(auditFinding('A06', 'pending', 'SKILL.md', '未见输入或参数的前置校验约定', '非法输入进入执行后才失败，浪费一次完整调用', '在执行前检查必需输入、类型和范围，非法输入直接拒绝', '构造非法输入用例，确认不进入昂贵执行'));
  }
  if (/(异步|长任务|后台任务|轮询|超时)/.test(instructionText) && !/(任务标识|taskId|状态查询|重复提交)/i.test(instructionText)) {
    findings.push(auditFinding('A07', 'pending', 'SKILL.md', '涉及异步/长任务，已读文本未见原任务状态约定', '如果宿主也未处理，超时重提交可能产生重复开销和副作用', '核对宿主与工具能力，明确真实任务标识、等待、查询或停止约定', '模拟丢回执，验证不会盲目提交；不能仅靠关键词认定能力缺失'));
  }
  if (/(缓存|复用)/.test(instructionText) && !/(失效|过期|版本|变化时)/.test(instructionText)) {
    findings.push(auditFinding('A08', 'pending', 'SKILL.md', '提到缓存/复用，已读正文未见失效线索', '失效逻辑可能位于程序或宿主，缺少文本线索不证明没有实现', '核对身份、版本、范围、用途及时效约定与实现', '构造变化用例，确认旧结果不会误用'));
  }
  const lineOwners = new Map();
  for (const [path, text] of texts) {
    if (!path.toLowerCase().endsWith('.md') && !path.toLowerCase().endsWith('.txt')) continue;
    let inFence = false;
    for (const rawLine of text.split(/\r?\n/)) {
      if (/^```/.test(rawLine.trim())) { inFence = !inFence; continue; }
      if (inFence) continue;
      const isHeading = /^\s*#/.test(rawLine);
      const line = rawLine.replace(/^[#>*\-\s]+|[\s。；;]+$/g, '');
      if (isHeading || line.length < 10 || /^(---|\||node\s)/.test(line)) continue;
      if (!lineOwners.has(line)) lineOwners.set(line, new Set());
      lineOwners.get(line).add(path);
    }
  }
  for (const [line, owners] of lineOwners) {
    if (owners.size >= 2) {
      findings.push(auditFinding('A09', 'pending', [...owners].sort().join(', '), `同一规定出现在多个文件：“${line.slice(0, 40)}…”`, '重复维护的规定容易分叉，执行方需反复判断以哪处为准', '保留单一权威位置，其余改为引用', '同一规则只剩一处定义，其余为链接'));
    }
  }
  for (const [path, text] of texts) {
    if (!path.toLowerCase().endsWith('.md')) continue;
    for (const match of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      let target;
      try { target = decodeURIComponent(match[1]); } catch {
        findings.push(auditFinding('A10', 'issue', path, `Invalid link encoding: ${match[1]}`, '引用无法解析会阻断对应读取', '修复链接编码', '链接可解析且定位正确', 'error'));
        continue;
      }
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) continue;
      const resolved = resolve(join(root, path, '..'), target);
      const referenceState = localReferenceState(root, resolved);
      if (referenceState === 'missing') {
        findings.push(auditFinding('A10', 'issue', path, `引用不存在：${target}`, '按需加载时读取失败，执行只能退化为猜测或全量扫描', '修正路径或删除失效引用', '重新运行audit，A10通过', 'error'));
      } else if (referenceState !== 'exists') {
        findings.push(auditFinding('A10', 'pending', path, `引用未越界读取：${target} (${referenceState})`, '授权范围外或符号链接目标未核实，不能判定存在或缺失', '明确范围后人工核对，不自动扩展读取', '报告未覆盖范围，不将其当作通过'));
      }
    }
  }
  for (const item of findings) {
    const pattern = ({ N01: /^---/m, N02: /description\s*:/, N03: /version\s*:/, A03: /逐个|逐条|批量|汇总|解析|转换/, A04: /最终回复|输出完整|输出整篇/, A05: /MCP|工具/, A06: /输入|材料|参数|来源/, A07: /异步|长任务|后台任务|轮询|超时/, A08: /缓存|复用/, A10: /\]\(/ })[item.ruleId];
    const semanticHint = /^A0[3-8]$/.test(item.ruleId);
    const paths = semanticHint ? ['SKILL.md', ...files.filter((file) => AUDIT_REFERENCE_TEXT.test(file.relative)).map((file) => file.relative)] : texts.has(item.path) ? [item.path] : item.path === 'metadata' ? [...Object.keys(metadata), 'SKILL.md'] : item.path.split(', ').filter((path) => texts.has(path));
    item.locations = paths.flatMap((sourcePath) => {
      const documentText = texts.get(sourcePath) ?? '';
      const match = pattern?.exec(documentText);
      if (semanticHint && !match) return [];
      return [{ path: sourcePath, line: match ? documentText.slice(0, match.index).split(/\r?\n/).length : 1 }];
    });
    if (!item.locations.length) item.locations = [{ path: texts.has(item.path) ? item.path : 'SKILL.md', line: 1 }];
    item.locationMeaning = 'review_anchor_not_a_semantic_verdict';
  }
  return { schemaVersion: '1.0', skillVersion: VERSION, mode: 'audit', target: { dir: root, skillName: frontmatter?.name ?? null, skillDeclaredVersion: frontmatter?.version ?? null, files: files.length }, summary: summarize(findings), coverage, findings, limitations };
}

function summarize(findings) {
  return {
    errors: findings.filter((finding) => finding.severity === 'error').length,
    issues: findings.filter((finding) => finding.status === 'issue').length,
    pending: findings.filter((finding) => finding.status === 'pending').length,
    rulesFired: findings.length,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [mode, firstPath, secondPath, ...extra] = process.argv.slice(2);
    requireValue(extra.length === 0, 'Unexpected arguments');
    requireValue((mode === 'analyze' && firstPath && !secondPath) || (mode === 'compare' && firstPath && secondPath) || (mode === 'audit' && firstPath && !secondPath), 'Usage: node scripts/optimizer.mjs audit <skill-dir> | analyze trace.json | compare baseline.json candidate.json');
    const result = mode === 'audit' ? auditSkill(firstPath) : mode === 'analyze' ? analyzeTrace(readJson(firstPath)) : compareRuns(readJson(firstPath), readJson(secondPath));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (mode === 'compare' && result.status !== 'observed_improvement') process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ status: 'invalid_input', message: error.message })}\n`);
    process.exitCode = 1;
  }
}