// Offline tests with synthetic fixtures; no network access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {audit, cited} from '../ci/audit.mjs';

const record = () => ({
  id: 'example-1',
  failed: {run: 7000001, job: 8000001, sha: 'abcdef0123'.repeat(4), step: 'Run tests'},
  passed: {run: 7000002, job: 8000002, sha: '9876543fed'.repeat(4), step: 'Run tests'},
  summary: 'A timing assumption broke one assertion',
  evidence: 'The assertion ran before the element appeared.',
  fix: 'The test now waits for the element.'
});

const input = () => ({
  id: '0123456789',
  step: 'Run tests',
  diagnostic: ['Error: expected element to be visible'],
  context: ['  at tests/cart.spec.mjs:12:3  '],
  environment: []
});

const data = () => ({inputs: [input()], links: [{id: '0123456789', incident: 'example-1'}], records: [record()]});
const run = ({inputs, links, records}) => audit(inputs, links, records);

test('accepts clean data, including general terms and hosted runner paths', () => {
  const value = data();
  value.inputs[0].environment = [
    'example-org/example-repo records.json timeout flaky fix',
    '/home/runner/work/repo C:\\Users\\runneradmin\\AppData /Users/runner/work',
    'actions/checkout@v4 pnpm@9.1.0 token: ***',
    'unrelated hash 1111111 and number 70000019'
  ];
  assert.equal(run(value), true);
});

test('rejects leaks without repeating them', () => {
  const {passed, failed, summary, evidence, fix} = record();
  // Secrets are built from parts so that secret scanners do not flag this file.
  const leaks = [
    `run ${passed.run}`,
    `job_id=${passed.job}`,
    `job ${failed.job}`,
    `HEAD is now at ${passed.sha.slice(0, 7)}`,
    `describe v1.0-3-g${failed.sha}`,
    `run \u001b[32m${passed.run}\u001b[0m`,
    'see https://github.com/example-org/example-repo/pull/7',
    'https://raw.githubusercontent.com/example-org/example-repo/main/a',
    summary.toUpperCase(),
    evidence,
    `note: ${fix}`,
    'C:\\Users\\someone\\project',
    'C:/Users/someone/project',
    '/home/someone/project',
    '/Users/runner-someone/project',
    'someone@example.com',
    'ghp_' + 'A1'.repeat(18),
    'password' + '=hunter2hunter2'
  ];
  for (const name of ['diagnostic', 'context', 'environment']) {
    for (const leak of leaks) {
      const value = data();
      value.inputs[0][name] = ['ok', leak];
      assert.throws(() => run(value), error => error.message.startsWith('inputs[0]: ') && !error.message.includes(leak));
    }
  }
});

test('rejects an explanation wrapped over several lines', () => {
  const value = data();
  value.inputs[0].context = ['The test now waits', '  for the element.'];
  assert.throws(() => run(value), /explanation or fix/);
});

test('rejects bad shapes and coverage', () => {
  const changes = [
    d => { d.inputs[0].id = 'ABCDEF0123'; },
    d => { d.inputs[0].extra = 1; },
    d => { delete d.inputs[0].environment; },
    d => { d.inputs[0].diagnostic = []; },
    d => { d.inputs[0].context = [1]; },
    d => { d.inputs[0].step = 'Run test'; },
    d => { d.inputs[0] = null; },
    d => { d.links[0].extra = 1; },
    d => { d.links[0].id = 'ffffffffff'; },
    d => { d.links[0].incident = 'absent'; },
    d => { d.links = []; },
    d => { d.records.push({...record(), id: 'example-2'}); },
    d => { d.inputs.push(input()); d.links.push({...d.links[0]}); d.records.push({...record(), id: 'example-2'}); },
    d => { delete d.records[0].passed; },
    d => { d.records[0].passed.sha = 'short'; },
    d => { delete d.records[0].fix; }
  ];
  for (const change of changes) {
    const value = data();
    change(value);
    assert.throws(() => run(value), Error);
  }
  assert.throws(() => audit(null, [], []), /three arrays/);
});

test('replaces unexpected errors', () => {
  const value = data();
  Object.defineProperty(value.inputs[0], 'step', {enumerable: true, get() { throw new Error('private'); }});
  assert.throws(() => run(value), {message: 'audit failed on malformed data'});
});

const answer = (evidence, steps = []) => ({response: {groups: [{evidence}]}, steps});
const call = (tool, result, id = '0123456789') => ({round: 1, id, tool, reason: 'check', result});

test('direct mode accepts only whole lines from the three arrays', () => {
  const value = input();
  assert.equal(cited(value, answer(['at tests/cart.spec.mjs:12:3']), 'direct'), true);
  assert.equal(cited(value, answer(['wrong', value.diagnostic[0]]), 'direct'), true);
  for (const evidence of [[], [''], ['expected element'], [value.step], [null]]) {
    assert.equal(cited(value, answer(evidence), 'direct'), false);
  }
  assert.equal(cited(value, {}, 'direct'), false);
  assert.equal(cited(value, answer(value.diagnostic), 'other'), false);
});

test('agent mode accepts only lines from requested and matching results', () => {
  const value = input();
  const evidence = value.diagnostic;
  assert.equal(cited(value, answer(evidence), 'agent'), false);
  assert.equal(cited(value, answer(evidence, [call('diagnostic', [...evidence])]), 'agent'), true);
  assert.equal(cited(value, answer(evidence, [call('context', value.context)]), 'agent'), false);
  assert.equal(cited(value, answer(evidence, [call('diagnostic', ['other'])]), 'agent'), false);
  assert.equal(cited(value, answer(evidence, [call('diagnostic', evidence, 'ffffffffff')]), 'agent'), false);
  assert.equal(cited(value, answer([value.step], [call('context', value.context)]), 'agent'), false);
});
