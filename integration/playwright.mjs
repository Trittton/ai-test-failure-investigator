// Adapter: Playwright JSON reporter output -> the core evidence bundle.
// Pure and in-memory. It reads text fields only; attachments, their paths and their bodies are never touched.
import { createHash } from 'node:crypto';
import { validateBundle } from '../core/investigate.mjs';
import { makeClean } from './text.mjs';

export const LIMITS = Object.freeze({
  items: 200, // failed or flaky tests turned into evidence items
  globalErrors: 10,
  nodes: 200_000, // suites visited
  depth: 64, // suite nesting
  title: 300,
  error: 1500,
  stack: 1500,
  code: 800,
  lines: 20, // step and console lines kept per item (the last ones)
  line: 240,
  attempts: 20,
});

const TEST_STATUSES = ['expected', 'unexpected', 'flaky', 'skipped'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');
const list = (value) => (Array.isArray(value) ? value.filter(isObject) : []);

// Deterministic for the same report. Repeated identities get a numeric suffix.
function stableId(parts, seen) {
  const base = JSON.stringify(parts);
  for (let n = seen.get(base) ?? 0; ; n += 1) {
    const id = createHash('sha256').update(n === 0 ? base : `${base}#${n}`).digest('hex').slice(0, 12);
    if (!seen.has(id)) {
      seen.set(id, true);
      seen.set(base, n + 1);
      return id;
    }
  }
}

function stepLines(steps) {
  const out = [];
  const stack = list(steps).map((step) => ({ step, depth: 0 })).reverse();
  for (let budget = 2000; stack.length > 0 && budget > 0; budget -= 1) {
    const { step, depth } = stack.pop();
    out.push(`${'  '.repeat(depth)}${text(step.title)}${step.error ? ' [failed]' : ''}`);
    if (depth < 4) for (const child of list(step.steps).reverse()) stack.push({ step: child, depth: depth + 1 });
  }
  return out;
}

// Text chunks only: an entry holding a binary `buffer` is skipped.
function outputLines(result) {
  const out = [];
  for (const stream of ['stdout', 'stderr']) {
    for (const entry of Array.isArray(result[stream]) ? result[stream].slice(-200) : []) {
      const chunk = typeof entry === 'string' ? entry : text(entry?.text);
      for (const line of chunk.slice(-20_000).split('\n')) if (line.trim() !== '') out.push(`${stream}: ${line.trim()}`);
    }
  }
  return out;
}

function testStatus(test, attempts) {
  if (TEST_STATUSES.includes(test.status)) return test.status;
  // Older or partial reports: derive it from the attempts.
  if (attempts.length === 0) return 'skipped';
  if (!attempts.includes('fail')) return 'expected';
  return attempts.includes('pass') ? 'flaky' : 'unexpected';
}

function errorText(result) {
  const messages = [text(result.error?.message), ...list(result.errors).map((error) => text(error.message))]
    .filter((message) => message.trim() !== '');
  return [...new Set(messages)].slice(0, 3).join('\n');
}

// Returns { bundle, tests, counts, outcome, omitted, truncated }.
// `tests` describes each bundle item (project, file, kind, ...) for the report; the bundle keeps the core contract.
export function fromPlaywright(report, { secrets = [], limits = LIMITS } = {}) {
  if (!isObject(report) || !Array.isArray(report.suites)) throw new TypeError('Not a Playwright JSON report');
  const clean = makeClean(secrets);
  const lines = (values) => values.slice(-limits.lines).map((line) => clean(line, limits.line)).filter((line) => line !== '');
  const seen = new Map();
  const items = [];
  const tests = [];
  const counts = { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, timedOut: 0, globalErrors: 0 };
  let omitted = 0;
  let truncated = false;

  function addTest(test, spec, titles, file) {
    const results = list(test.results);
    const expected = text(test.expectedStatus) || 'passed';
    const ran = results.filter((result) => result.status !== 'skipped');
    // An attempt passes when it ends as the test declares, so test.fail() and unexpected passes are handled.
    const attempts = ran.map((result) => (result.status === expected ? 'pass' : 'fail'));
    const status = testStatus(test, attempts);
    counts.total += 1;
    if (status === 'expected') counts.passed += 1;
    if (status === 'skipped') counts.skipped += 1;
    if (status !== 'unexpected' && status !== 'flaky') return;
    counts[status === 'flaky' ? 'flaky' : 'failed'] += 1;
    const timedOut = ran.some((result) => result.status === 'timedOut');
    if (timedOut) counts.timedOut += 1;
    if (items.length >= limits.items) {
      omitted += 1;
      return;
    }

    const project = text(test.projectName) || text(test.projectId);
    const id = stableId(['test', file, ...titles, text(spec.title), project], seen);
    // The last attempt that did not end as expected carries the evidence.
    const final = ran.findLast((result) => result.status !== expected) ?? results.at(-1) ?? {};
    let error = errorText(final);
    if (final.status === 'timedOut' && !/time(?:d )?out/i.test(error)) {
      const limit = Number.isFinite(test.timeout) ? ` after ${test.timeout} ms` : '';
      error = `Test timed out${limit}.${error ? `\n${error}` : ''}`;
    } else if (error === '' && final.status === 'interrupted') {
      error = 'The test run was interrupted.';
    } else if (error === '' && final.status === 'passed') {
      error = 'The test passed but was expected to fail.';
    }
    const title = [...titles, text(spec.title)].filter((part) => part !== '').slice(-8).join(' > ');

    items.push({
      id,
      title: clean(project ? `${title} [${project}]` : title, limits.title),
      error: clean(error, limits.error),
      stack: clean(text(final.error?.stack), limits.stack),
      code: clean(text(final.error?.snippet), limits.code),
      steps: lines(stepLines(final.steps)),
      network: [], // the JSON reporter records none
      console: lines(outputLines(final)),
      attempts: attempts.length > 0 ? attempts.slice(-limits.attempts) : ['fail'],
    });
    tests.push({
      id,
      project: clean(project, 80),
      file: clean(file, limits.line),
      line: Number.isInteger(spec.line) ? spec.line : null,
      kind: status === 'flaky' ? 'flaky' : 'failed',
      timedOut,
    });
  }

  // Explicit stack: depth-first in report order, no recursion limit to hit.
  const stack = list(report.suites).map((suite) => ({ suite, path: [], depth: 0 })).reverse();
  let nodes = 0;
  while (stack.length > 0) {
    const { suite, path, depth } = stack.pop();
    nodes += 1;
    if (nodes > limits.nodes) {
      truncated = true;
      break;
    }
    const titles = text(suite.title) ? [...path, text(suite.title)] : path;
    for (const spec of list(suite.specs)) {
      for (const test of list(spec.tests)) addTest(test, spec, titles, text(spec.file) || text(suite.file));
    }
    const children = list(suite.suites);
    if (children.length > 0 && depth >= limits.depth) {
      truncated = true;
      continue;
    }
    for (const child of children.reverse()) stack.push({ suite: child, path: titles, depth: depth + 1 });
  }

  // Errors raised outside any test: global setup, config, a crashed worker.
  const globalErrors = list(report.errors);
  counts.globalErrors = globalErrors.length;
  for (const error of globalErrors.slice(0, limits.globalErrors)) {
    const id = stableId(['global', clean(text(error.message), limits.error)], seen);
    items.push({
      id,
      title: 'Global error (outside any test)',
      error: clean(text(error.message) || text(error.value), limits.error),
      stack: clean(text(error.stack), limits.stack),
      code: clean(text(error.snippet), limits.code),
      steps: [],
      network: [],
      console: [],
      attempts: ['fail'],
    });
    tests.push({ id, project: '', file: clean(text(error.location?.file), limits.line), line: null, kind: 'global', timedOut: false });
  }
  omitted += Math.max(0, globalErrors.length - limits.globalErrors);

  // The run's own verdict, reported and never changed. Playwright's stats cover what a truncated walk missed.
  const failed = counts.failed > 0 || counts.globalErrors > 0 || Number(report.stats?.unexpected) > 0;
  return {
    bundle: validateBundle({ schema: 1, items }),
    tests,
    counts,
    outcome: failed ? 'failed' : 'passed',
    omitted,
    truncated,
  };
}
