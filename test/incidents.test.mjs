// Offline tests with synthetic fixtures; no network access and no real incidents.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareJob, jobApiUrl, links, main, validateRecord, validateRecords, verifyOnline} from '../incidents/check.mjs';

const fixture = () => ({
  id: 'example-1',
  repo: 'example-org/example-repo',
  workflow: 'CI',
  job: 'test (ubuntu-latest, 22)',
  failed: {run: 100, job: 1001, sha: 'a'.repeat(40), step: 'Run tests', at: '2025-03-01T10:00:00Z'},
  passed: {run: 101, job: 1002, sha: 'b'.repeat(40), step: 'Run tests', at: '2025-03-01T11:00:00Z'},
  cause: 'test',
  summary: 'A timing assumption made one assertion fail.',
  evidence: 'The assertion in @playwright/test timed out; the fix waits for the element.',
  fix: 'Replaced a fixed delay with an explicit wait.',
  source: 'https://github.com/example-org/example-repo/pull/7'
});

const apiJob = (record, side) => {
  const conclusion = side === 'failed' ? 'failure' : 'success';
  return {
    id: record[side].job,
    run_id: record[side].run,
    head_sha: record[side].sha,
    name: record.job,
    workflow_name: record.workflow,
    conclusion,
    started_at: record[side].at,
    steps: [{name: 'Set up job', conclusion: 'success'}, {name: record[side].step, conclusion}]
  };
};

const reply = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body
});

const fakeFetch = record => async url =>
  reply(200, apiJob(record, url === jobApiUrl(record, 'failed') ? 'failed' : 'passed'));

// Applies one change to a fresh fixture and expects an error for the given field.
const rejects = (change, field) => {
  const record = fixture();
  change(record);
  const errors = validateRecord(record);
  assert(errors.some(error => error.startsWith(field)), `${field}: ${JSON.stringify(errors)}`);
  return errors;
};

test('accepts a valid record, including a re-run of the same run and commit', () => {
  assert.deepEqual(validateRecords([fixture()]), []);
  const rerun = fixture();
  rerun.passed.run = rerun.failed.run;
  rerun.passed.sha = rerun.failed.sha;
  rerun.source = 'https://github.com/Example-Org/example-repo/commit/' + 'c'.repeat(40);
  assert.deepEqual(validateRecord(rerun), []);
});

test('rejects malformed fields', () => {
  rejects(r => { r.id = ''; }, 'id');
  rejects(r => { r.repo = 'example-org/..'; }, 'repo');
  rejects(r => { r.failed.run = '100'; }, 'failed.run');
  rejects(r => { r.passed.job = 1.5; }, 'passed.job');
  rejects(r => { r.failed.sha = 'abc123'; }, 'failed.sha');
  rejects(r => { r.failed.step = ' '; }, 'failed.step');
  rejects(r => { r.failed.at = '2025-03-01'; }, 'failed.at');
  rejects(r => { r.failed.at = '2025-02-30T10:00:00Z'; }, 'failed.at');
  rejects(r => { r.cause = 'flaky'; }, 'cause');
  rejects(r => { delete r.fix; }, 'fix');
  rejects(r => { r.log = 'output'; }, 'record');
  rejects(r => { r.passed.author = 'someone'; }, 'passed:');
  rejects(r => { r.failed = null; }, 'failed');
  assert.deepEqual(validateRecord(null), ['record: must be an object']);
});

test('requires a later success from a different job', () => {
  rejects(r => { r.passed.at = r.failed.at; }, 'passed.at');
  rejects(r => { r.passed.at = '2025-03-01T11:00:00+02:00'; }, 'passed.at');
  rejects(r => { r.passed.job = r.failed.job; }, 'passed.job');
});

test('accepts only commit or pull request links on the same repository', () => {
  for (const source of [
    'http://github.com/example-org/example-repo/pull/7',
    'https://github.com/other-org/example-repo/pull/7',
    'https://github.com.example.com/example-org/example-repo/pull/7',
    'https://github.com/example-org/example-repo/issues/7',
    'https://github.com/example-org/example-repo/pull/7?token=1'
  ]) rejects(r => { r.source = source; }, 'source');
});

test('rejects secrets, logs and personal details without repeating them', () => {
  // Built from parts so that secret scanners do not flag this file.
  const unsafe = [
    'ghp_' + 'A1'.repeat(18),
    'password' + '=hunter2hunter2',
    'reported by someone@example.com',
    'thanks @someone',
    'failed in C:\\Users\\someone\\project',
    'failed in /home/someone/project',
    'first line\nsecond line',
    'x'.repeat(1001)
  ];
  for (const value of unsafe) {
    const errors = rejects(r => { r.evidence = value; }, 'evidence');
    assert(!errors.join().includes(value));
  }
  rejects(r => { r.failed.step = 'ghp_' + 'B2'.repeat(18); }, 'failed.step');
  const runner = fixture();
  runner.evidence = 'Missing file under /home/runner/work.';
  assert.deepEqual(validateRecord(runner), []);
});

test('enforces unique record ids and job ids across the file', () => {
  const second = fixture();
  assert(validateRecords([fixture(), second]).some(error => error.includes('duplicate record id')));
  second.id = 'example-2';
  second.failed.job = 2001;
  assert(validateRecords([fixture(), second]).some(error => error.includes('job id 1002')));
  second.passed.job = 2002;
  assert.deepEqual(validateRecords([fixture(), second]), []);
  assert.notDeepEqual(validateRecords([]), []);
  assert.notDeepEqual(validateRecords({}), []);
});

test('builds reusable links', () => {
  const record = fixture();
  const built = links(record);
  assert.equal(built.failed.job, 'https://github.com/example-org/example-repo/actions/runs/100/job/1001');
  assert.equal(built.passed.run, 'https://github.com/example-org/example-repo/actions/runs/101');
  assert.equal(built.passed.commit, 'https://github.com/example-org/example-repo/commit/' + 'b'.repeat(40));
  assert.equal(built.source, record.source);
  assert.equal(jobApiUrl(record, 'failed'), 'https://api.github.com/repos/example-org/example-repo/actions/jobs/1001');
});

test('compares every public job field', () => {
  const record = fixture();
  for (const side of ['failed', 'passed']) {
    assert.deepEqual(compareJob(record, side, apiJob(record, side)), []);
    for (const field of ['id', 'run_id', 'head_sha', 'name', 'workflow_name', 'conclusion', 'started_at']) {
      const job = {...apiJob(record, side), [field]: null};
      assert.deepEqual(compareJob(record, side, job), [`example-1.${side}: ${field} does not match`]);
    }
    assert.match(compareJob(record, side, {...apiJob(record, side), steps: []})[0], /step not found/);
    const skipped = apiJob(record, side);
    skipped.steps[1].conclusion = 'skipped';
    assert.match(compareJob(record, side, skipped)[0], /step conclusion/);
  }
  assert.notDeepEqual(compareJob(record, 'failed', null), []);
});

test('verifies both jobs without sending credentials', async () => {
  const record = fixture();
  const calls = [];
  const errors = await verifyOnline([record], {fetch: (url, options) => {
    calls.push(url);
    assert(!Object.keys(options.headers).some(name => name.toLowerCase() === 'authorization'));
    return fakeFetch(record)(url);
  }});
  assert.deepEqual(errors, []);
  assert.deepEqual(calls, [jobApiUrl(record, 'failed'), jobApiUrl(record, 'passed')]);
});

test('reports API failures and stops at the rate limit', async () => {
  const record = fixture();
  const missing = await verifyOnline([record], {fetch: async () => reply(404)});
  assert.equal(missing.length, 2);
  assert.match(missing[0], /HTTP 404/);
  const offline = await verifyOnline([record], {fetch: async () => { throw new Error('offline'); }});
  assert.match(offline[0], /request failed/);
  let calls = 0;
  const limited = await verifyOnline([record], {fetch: async () => {
    calls++;
    return reply(403, null, {'x-ratelimit-remaining': '0'});
  }});
  assert.equal(calls, 1);
  assert.match(limited[0], /rate limit/);
});

test('makes no request for invalid records', async () => {
  const record = fixture();
  record.repo = '../..';
  const errors = await verifyOnline([record], {fetch: () => assert.fail('unexpected request')});
  assert.notDeepEqual(errors, []);
});

test('command line is offline by default and returns useful exit codes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'incidents-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'records.json');
  writeFileSync(file, JSON.stringify([fixture()]));
  const output = [];
  const io = {log: line => output.push(line), error: line => output.push(line), fetch: () => assert.fail('unexpected request')};
  assert.equal(await main([file], io), 0);
  assert.equal(await main([file, '--online'], {...io, fetch: fakeFetch(fixture())}), 0);
  assert.equal(await main([file, '--unknown'], io), 2);
  assert.equal(await main([join(dir, 'absent.json')], io), 1);
  writeFileSync(file, '{broken');
  assert.equal(await main([file], io), 1);
  assert.equal(output.at(-1), 'Records file is not valid JSON.');
});
test('a matrix edit can rename the passing job without weakening the name check', () => {
  const r = fixture();
  r.passed.jobName = 'test (ubuntu-latest, 24)';
  assert.deepEqual(validateRecord(r), []);
  const after = apiJob(r, 'passed');
  assert(compareJob(r, 'passed', after).length > 0);
  assert.deepEqual(compareJob(r,'passed',{...after,name:r.passed.jobName}), []);
  assert.deepEqual(compareJob(r,'failed',apiJob(r,'failed')), []);
  r.failed.jobName = r.passed.jobName;
  assert(validateRecord(r).length > 0);
});
