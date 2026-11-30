import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeTrace, compareRuns, validateTrace } from '../scripts/optimizer.mjs';

function event(id, kind, startMs, extra = {}) {
  return { id, kind, startMs, endMs: startMs + 10, status: 'success', ...extra };
}

function resource(extra = {}) {
  return { id: 'document-a', version: 'hash-v1', scope: 'user-a/project-a', selector: 'all', purpose: 'extract', ...extra };
}

function trace(events = [event('step-1', 'validate', 0)], duration = 100, repeat = 1) {
  return {
    schemaVersion: '1.0',
    run: { id: `run-${repeat}`, skillVersion: 'business-v1', repeat, status: 'success', startMs: 0, endMs: duration },
    context: { caseId: 'case-a', inputVersion: 'input-v1', authorizationScope: 'user-a/project-a', modelVersion: 'model-v1', toolVersion: 'tool-v1', environmentVersion: 'host-v1', cacheState: 'cold' },
    quality: { businessCorrect: true, coverageComplete: true, evidenceValid: true, authorizationPreserved: true, sideEffectsCorrect: true },
    events,
  };
}

function repeats(duration) {
  return [1, 2, 3].map((repeat) => trace(undefined, duration, repeat));
}

test('R01 records exact unchanged read evidence without claiming saved wall time', () => {
  const result = analyzeTrace(trace([event('read-1', 'parse_document', 0, { resource: resource() }), event('read-2', 'parse_document', 20, { resource: resource() })]));
  assert.equal(result.findings[0].ruleId, 'R01');
  assert.deepEqual(result.findings[0].eventIds, ['read-1', 'read-2']);
  assert.equal(result.findings[0].observedRepeatMs, 10);
  assert.equal(result.metrics.wallMs, 100);
});

for (const [label, change] of Object.entries({ version: { version: 'hash-v2' }, scope: { scope: 'user-b/project-b' }, selector: { selector: 'page-2' }, purpose: { purpose: 'verify-original' } })) {
  test(`R01 preserves reads with a different ${label}`, () => {
    const result = analyzeTrace(trace([event('read-1', 'read_document', 0, { resource: resource() }), event('read-2', 'read_document', 20, { resource: resource(change) })]));
    assert.equal(result.findings.length, 0);
  });
}

test('R01 preserves explicit refresh and overlapping reads', () => {
  assert.equal(analyzeTrace(trace([event('a', 'read_document', 0, { resource: resource() }), event('b', 'read_document', 20, { resource: resource(), forceRefresh: true })])).findings.length, 0);
  assert.equal(analyzeTrace(trace([event('a', 'read_document', 0, { resource: resource() }), event('b', 'read_document', 5, { resource: resource() })])).findings.length, 0);
});

test('R01 retains an earlier completed read when a later read overlaps', () => {
  const result = analyzeTrace(trace([event('a', 'read_document', 0, { resource: resource() }), event('b', 'read_document', 5, { resource: resource(), endMs: 35 }), event('c', 'read_document', 20, { resource: resource() })]));
  assert.deepEqual(result.findings[0].eventIds, ['a', 'c']);
});

test('missing resource versions are not guessed', () => {
  const result = analyzeTrace(trace([event('a', 'read_document', 0), event('b', 'read_document', 20)]));
  assert.equal(result.findings.length, 0);
  assert.ok(result.limitations.some((entry) => entry.includes('lack versioned')));
});

test('R02 detects unchanged deterministic failures but not transient retries', () => {
  const failure = { toolName: 'save-config', requestFingerprint: 'request-v1', resource: resource(), status: 'failed', errorKind: 'configuration', effect: 'write' };
  assert.equal(analyzeTrace(trace([event('a', 'tool', 0, failure), event('b', 'tool', 20, failure)])).findings[0].ruleId, 'R02');
  assert.equal(analyzeTrace(trace([event('a', 'tool', 0, { ...failure, errorKind: 'transient' }), event('b', 'tool', 20, { ...failure, errorKind: 'transient' })])).findings.length, 0);
});

test('R02 preserves corrected arguments', () => {
  const failure = { toolName: 'save-config', requestFingerprint: 'request-v1', resource: resource(), status: 'failed', errorKind: 'configuration' };
  assert.equal(analyzeTrace(trace([event('a', 'tool', 0, failure), event('b', 'tool', 20, { ...failure, requestFingerprint: 'request-v2' })])).findings.length, 0);
});

test('R03 detects resubmission before original state is checked', () => {
  const pending = { logicalOperationId: 'operation-a', taskId: 'task-a', status: 'accepted' };
  const result = analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('b', 'submit_task', 20, pending)]));
  assert.equal(result.findings[0].ruleId, 'R03');
});

test('R03 preserves a real status check or an independent operation', () => {
  const pending = { logicalOperationId: 'operation-a', taskId: 'task-a', status: 'accepted' };
  assert.equal(analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('status', 'task_status', 15, { logicalOperationId: 'operation-a', taskId: 'task-a' }), event('b', 'submit_task', 30, pending)])).findings.length, 0);
  assert.equal(analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('b', 'submit_task', 20, { ...pending, logicalOperationId: 'operation-b' })])).findings.length, 0);
});

test('R03 requires the original task lookup to finish before resubmission', () => {
  const pending = { logicalOperationId: 'operation-a', taskId: 'task-a', status: 'accepted' };
  const result = analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('status', 'task_status', 15, { logicalOperationId: 'operation-a', taskId: 'task-a', endMs: 40 }), event('b', 'submit_task', 20, pending)]));
  assert.equal(result.findings[0].ruleId, 'R03');
});

test('R03 does not accept a lookup for another task', () => {
  const pending = { logicalOperationId: 'operation-a', taskId: 'task-a', status: 'accepted' };
  const result = analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('status', 'task_status', 15, { logicalOperationId: 'operation-a', taskId: 'task-b' }), event('b', 'submit_task', 30, pending)]));
  assert.equal(result.findings[0].ruleId, 'R03');
});

test('R03 retains unresolved original tasks after a failed resubmission', () => {
  const pending = { logicalOperationId: 'operation-a', taskId: 'task-a', status: 'accepted' };
  const result = analyzeTrace(trace([event('a', 'submit_task', 0, pending), event('b', 'submit_task', 20, { ...pending, status: 'failed' }), event('c', 'submit_task', 40, pending)]));
  assert.deepEqual(result.findings.map((entry) => entry.eventIds), [['a', 'b'], ['a', 'c']]);
});

test('malformed, incomplete and contradictory traces are rejected', () => {
  assert.throws(() => validateTrace({}), /schemaVersion/);
  const missingQuality = trace();
  delete missingQuality.quality.evidenceValid;
  assert.throws(() => validateTrace(missingQuality), /evidenceValid/);
  assert.throws(() => validateTrace(trace([event('same', 'model', 0), event('same', 'model', 20)])), /Duplicate/);
  assert.throws(() => validateTrace(trace([event('outside', 'tool', 95)])), /outside/);
});

test('comparison accepts only paired quality-preserving sample improvement', () => {
  const result = compareRuns(repeats(100), repeats(70));
  assert.equal(result.status, 'observed_improvement');
  assert.equal(result.cases[0].candidateMedianMs, 70);
});

test('comparison rejects dropped cases and changed cache conditions', () => {
  assert.equal(compareRuns(repeats(100), repeats(70).slice(1)).status, 'not_comparable');
  const changedCache = repeats(70);
  changedCache[0].context.cacheState = 'warm';
  assert.equal(compareRuns(repeats(100), changedCache).status, 'not_comparable');
});

for (const qualityField of ['businessCorrect', 'coverageComplete', 'evidenceValid', 'authorizationPreserved', 'sideEffectsCorrect']) {
  test(`comparison blocks false ${qualityField}`, () => {
    const incomplete = repeats(20);
    incomplete[0].quality[qualityField] = false;
    assert.equal(compareRuns(repeats(100), incomplete).status, 'quality_blocked');
  });
}

test('comparison does not call fast failure or unfinished work an improvement', () => {
  const failed = repeats(20);
  failed[0].run.status = 'failed';
  assert.equal(compareRuns(repeats(100), failed).status, 'quality_blocked');
});

test('comparison reports insufficient samples, regression and no improvement', () => {
  assert.equal(compareRuns(repeats(100).slice(0, 2), repeats(70).slice(0, 2)).status, 'insufficient_samples');
  assert.equal(compareRuns(repeats(100), repeats(110)).status, 'regression');
  assert.equal(compareRuns(repeats(100), repeats(100)).status, 'no_improvement');
});

test('comparison checks per-case tail rather than hiding regressions in pooled averages', () => {
  const candidate = repeats(70);
  candidate[2].run.endMs = 120;
  assert.equal(compareRuns(repeats(100), candidate).status, 'regression');
});

test('comparison rejects duplicate case-repeat identities', () => {
  assert.throws(() => compareRuns([trace(), trace()], repeats(70)), /Duplicate caseId/);
});