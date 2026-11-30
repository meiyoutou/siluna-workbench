import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));

function cli(args) {
  return spawnSync(process.execPath, ['scripts/optimizer.mjs', ...args], { cwd: root, encoding: 'utf8' });
}

test('CLI demo finds three evidence-backed candidate rules', () => {
  const result = cli(['analyze', 'examples/trace-duplicate.json']);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(output.findings.map((entry) => entry.ruleId), ['R01', 'R02', 'R03']);
  assert.equal(output.metrics.wallMs, 1000);
});

test('CLI compares synthetic paired examples without claiming production gains', () => {
  const result = cli(['compare', 'examples/baseline.json', 'examples/candidate.json']);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'observed_improvement');
  assert.equal(output.cases[0].baselineMedianMs, 110);
  assert.equal(output.cases[0].candidateMedianMs, 75);
  assert.ok(output.limitations.some((entry) => entry.includes('not a production')));
});

test('CLI uses exit two for a valid gate without improvement', () => {
  const result = cli(['compare', 'examples/baseline.json', 'examples/baseline.json']);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, 'no_improvement');
});

test('CLI rejects incorrect input shape without business execution', () => {
  const result = cli(['analyze', 'templates/execution-contract.json']);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr).status, 'invalid_input');
  assert.equal(result.stdout, '');
});

test('CLI rejects unknown mode and extra arguments', () => {
  assert.equal(cli(['run-business', 'examples/trace-duplicate.json']).status, 1);
  assert.equal(cli(['analyze', 'examples/trace-duplicate.json', 'extra']).status, 1);
});