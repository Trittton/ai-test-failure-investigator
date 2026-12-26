// Offline tests for the GitHub Action: the Playwright adapter, the report agent, the renderer and the entry point.
// No network: model replies come from a stubbed fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateBundle } from '../core/investigate.mjs';
import { main } from '../integration/action.mjs';
import { investigateReport } from '../integration/agent.mjs';
import { fromPlaywright } from '../integration/playwright.mjs';
import { code, makeClean } from '../integration/text.mjs';

const TOKEN = `ghp_${'a'.repeat(36)}`;
const API_KEY = 'test-key-1234567890';
const EVIL_TITLE = 'evil `@octocat` <img src=x>\n## Injected ::error::boom';

const attempt = (status, extra = {}) => ({ status, retry: 0, duration: 5, errors: [], stdout: [], stderr: [], steps: [], attachments: [], ...extra });
const failed = (message, extra = {}) => attempt('failed', {
  error: { message, stack: `Error: ${message}\n    at tests/checkout.spec.ts:12:5`, snippet: '> 12 | await expect(total).toHaveText("42")' },
  errors: [{ message }],
  ...extra,
});
const run1 = (projectName, status, results, extra = {}) => ({ projectName, projectId: projectName, expectedStatus: 'passed', timeout: 30000, status, results, ...extra });
const spec = (title, tests, line = 10) => ({ title, file: 'checkout.spec.ts', line, column: 1, tests });

// 4 failed (one timed out), 1 flaky, 1 passed, 1 skipped, 1 global error -> 6 evidence items.
function playwrightReport() {
  const assertion = 'expect(locator).toHaveText(expected)\nExpected: "42"\nReceived: "41"';
  return {
    config: {},
    suites: [{
      title: 'checkout.spec.ts',
      file: 'checkout.spec.ts',
      specs: [],
      suites: [{
        title: 'Checkout',
        specs: [
          spec('shows total', [
            run1('chromium', 'unexpected', [failed(assertion), failed(assertion, {
              retry: 1,
              steps: [{ title: 'page.goto(/cart)', steps: [{ title: 'navigate' }] }, { title: 'expect.toHaveText', error: { message: 'x' } }],
              stdout: [{ text: `token=${TOKEN}\npassword=hunter2secret\n` }, { buffer: 'QkFTRTY0QlVGRkVS' }],
              attachments: [{ name: 'trace', contentType: 'application/zip', path: '../../../etc/passwd', body: 'QVRUQUNITUVOVEJPRFk=' }],
            })]),
            run1('firefox', 'unexpected', [failed(`${assertion}\nAuthorization: Bearer abcdefghijklmnop123`)]),
          ]),
          spec('applies coupon', [run1('chromium', 'flaky', [failed('TypeError: coupon is undefined'), attempt('passed', { retry: 1 })])], 20),
          spec('later', [run1('chromium', 'skipped', [attempt('skipped')])], 30),
          spec('ok', [run1('chromium', 'expected', [attempt('passed')])], 40),
          spec(EVIL_TITLE, [run1('chromium', 'unexpected', [failed('locator.click: waiting for locator("#pay")')])], 50),
        ],
        suites: [{ title: 'Deep', specs: [spec('loads slowly', [run1('chromium', 'unexpected', [attempt('timedOut')])], 60)] }],
      }],
    }],
    errors: [{ message: 'Error: global setup failed: connect ECONNREFUSED 127.0.0.1:5432', stack: 'Error: global setup failed\n    at global-setup.ts:3:1' }],
    stats: { expected: 1, unexpected: 4, flaky: 1, skipped: 1 },
  };
}

// ---- adapter ----

test('adapter walks nested suites and projects and counts every status', () => {
  const { bundle, tests, counts, outcome, omitted, truncated } = fromPlaywright(playwrightReport());
  validateBundle(bundle);
  assert.deepEqual(counts, { total: 7, passed: 1, failed: 4, flaky: 1, skipped: 1, timedOut: 1, globalErrors: 1 });
  assert.equal(bundle.items.length, 6);
  assert.equal(outcome, 'failed');
  assert.equal(omitted, 0);
  assert.equal(truncated, false);
  assert.deepEqual(tests.map((entry) => entry.kind), ['failed', 'failed', 'flaky', 'failed', 'failed', 'global']);
  assert.deepEqual(tests.map((entry) => entry.project), ['chromium', 'firefox', 'chromium', 'chromium', 'chromium', '']);
  assert.equal(bundle.items[0].title, 'checkout.spec.ts > Checkout > shows total [chromium]');
  assert.equal(bundle.items[4].title, 'checkout.spec.ts > Checkout > Deep > loads slowly [chromium]');
});

test('adapter keeps retries as attempts of one item and uses the last failing attempt', () => {
  const { bundle } = fromPlaywright(playwrightReport());
  const [first, , flaky, , timeout, global] = bundle.items;
  assert.deepEqual(first.attempts, ['fail', 'fail']);
  assert.deepEqual(first.steps, ['page.goto(/cart)', '  navigate', 'expect.toHaveText [failed]']);
  assert.match(first.code, /toHaveText/);
  assert.deepEqual(flaky.attempts, ['fail', 'pass']);
  assert.match(flaky.error, /coupon is undefined/);
  assert.deepEqual(timeout.attempts, ['fail']);
  assert.match(timeout.error, /^Test timed out after 30000 ms\./);
  assert.equal(global.title, 'Global error (outside any test)');
  assert.match(global.error, /ECONNREFUSED/);
});

test('adapter ids are stable, distinct per project and distinct for repeated identities', () => {
  const ids = fromPlaywright(playwrightReport()).bundle.items.map((item) => item.id);
  assert.deepEqual(fromPlaywright(playwrightReport()).bundle.items.map((item) => item.id), ids);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[0-9a-f]{12}$/);

  const twice = playwrightReport();
  twice.suites.push(structuredClone(twice.suites[0]));
  const doubled = fromPlaywright(twice).bundle.items.map((item) => item.id);
  assert.equal(new Set(doubled).size, doubled.length);
  assert.deepEqual(doubled.slice(0, 5), ids.slice(0, 5));
});

test('adapter never copies attachments, binary output or secrets', () => {
  const text = JSON.stringify(fromPlaywright(playwrightReport(), { secrets: ['hunter2secret'] }));
  for (const leak of [TOKEN, 'hunter2secret', 'abcdefghijklmnop123', 'QkFTRTY0QlVGRkVS', 'etc/passwd', 'QVRUQUNITUVOVEJPRFk']) {
    assert(!text.includes(leak), `leaked ${leak}`);
  }
  assert(text.includes('[REDACTED]'));
});

test('adapter handles expected failures, missing statuses, a clean run and bad input', () => {
  const report = { suites: [{ title: 'a.spec.ts', specs: [
    spec('known bug', [run1('chromium', 'expected', [attempt('failed')], { expectedStatus: 'failed' })]),
    spec('fixed bug', [run1('chromium', 'unexpected', [attempt('passed')], { expectedStatus: 'failed' })]),
    spec('no status', [{ results: [failed('boom'), attempt('passed')] }]),
    spec('interrupted', [run1('chromium', 'unexpected', [attempt('interrupted')])]),
    'not a spec',
  ] }, null, 7] };
  const { bundle, counts } = fromPlaywright(report);
  assert.deepEqual(counts, { total: 4, passed: 1, failed: 2, flaky: 1, skipped: 0, timedOut: 0, globalErrors: 0 });
  assert.match(bundle.items[0].error, /expected to fail/);
  assert.deepEqual(bundle.items[0].attempts, ['fail']);
  assert.deepEqual(bundle.items[1].attempts, ['fail', 'pass']);
  assert.match(bundle.items[2].error, /interrupted/);

  const clean = fromPlaywright({ suites: [{ title: 'a', specs: [spec('ok', [run1('chromium', 'expected', [attempt('passed')])])] }] });
  assert.equal(clean.bundle.items.length, 0);
  assert.equal(clean.outcome, 'passed');

  for (const bad of [null, [], {}, { suites: 'x' }, 'text']) assert.throws(() => fromPlaywright(bad), TypeError);
});

test('adapter bounds items, field sizes and nesting', () => {
  const many = { suites: [{ title: 'big', specs: Array.from({ length: 12 }, (_, index) => spec(`t${index}`, [
    run1('chromium', 'unexpected', [failed('x'.repeat(50_000), { stdout: Array.from({ length: 500 }, (_, n) => ({ text: `line ${n}\n` })) })]),
  ])) }] };
  const limits = { items: 5, globalErrors: 1, nodes: 1000, depth: 3, title: 50, error: 100, stack: 100, code: 100, lines: 4, line: 40, attempts: 2 };
  const { bundle, counts, omitted } = fromPlaywright(many, { limits });
  assert.equal(bundle.items.length, 5);
  assert.equal(counts.failed, 12);
  assert.equal(omitted, 7);
  assert(bundle.items[0].error.length <= 100);
  assert.deepEqual(bundle.items[0].console, ['stdout: line 496', 'stdout: line 497', 'stdout: line 498', 'stdout: line 499']);

  let deep = { title: 'leaf', specs: [spec('hidden', [run1('chromium', 'unexpected', [failed('boom')])])] };
  for (let level = 0; level < 10; level += 1) deep = { title: `s${level}`, suites: [deep] };
  const cut = fromPlaywright({ suites: [deep] }, { limits });
  assert.equal(cut.truncated, true);
  assert.equal(cut.bundle.items.length, 0);
});

// ---- text ----

test('text helpers redact credentials and neutralise Markdown', () => {
  const clean = makeClean(['my-literal-secret']);
  assert.equal(clean('\x1b[31mred\x1b[0m\x07 text', 100), 'red text');
  assert.equal(clean(42, 100), '');
  assert.equal(clean('a'.repeat(500), 50).length, 50);
  const redacted = clean(`key my-literal-secret https://user:pa55word@host/x API_KEY="abcd1234" sk-${'b'.repeat(24)} eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl`, 1000);
  for (const leak of ['my-literal-secret', 'pa55word', 'abcd1234', 'bbbbbbbb', 'eyJhbGci']) assert(!redacted.includes(leak), `leaked ${leak}`);
  assert.equal(code('a `b`\n## c @d'), "`a 'b' ## c @d`");
  assert.equal(code('   '), '`(none)`');
});

// ---- report agent ----

test('report agent reads only bundle text through bounded tools', async () => {
  const { bundle } = fromPlaywright(playwrightReport());
  const ids = bundle.items.map((item) => item.id);
  const answer = { groups: [{ ids, cause: 'unknown', hypothesis: 'h', evidence: ['e'], nextCheck: 'n' }] };
  const prompts = [];
  const replies = [{ calls: [{ id: ids[0], tool: 'steps', reason: 'see the last action' }, { id: ids[5], tool: 'error', reason: 'global' }] }, answer];
  const { response, steps } = await investigateReport(bundle, async (text, images) => {
    prompts.push(text);
    assert.deepEqual(images, []);
    return replies.shift();
  });
  assert.deepEqual(response, answer);
  assert.deepEqual(steps.map((step) => [step.round, step.tool]), [[1, 'steps'], [1, 'error']]);
  assert.deepEqual(steps[0].result, bundle.items[0].steps);
  // The opening shows an overview only; the stack arrives when asked for.
  assert(!prompts[0].includes('checkout.spec.ts:12:5'));
  assert(prompts[1].includes('expect.toHaveText [failed]'));

  const reject = (reply) => assert.rejects(investigateReport(bundle, async () => reply), TypeError);
  await reject(answer); // an answer before any evidence
  await reject({ calls: [{ id: ids[0], tool: 'network', reason: 'r' }] }); // no such tool for a report
  await reject({ calls: [{ id: '../../etc/passwd', tool: 'error', reason: 'r' }] }); // unknown id
  await assert.rejects(investigateReport({ schema: 1, items: [] }, async () => answer), TypeError);
});

// ---- entry point ----

async function workspace(t, report = playwrightReport()) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'investigator-action-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'results.json'), typeof report === 'string' ? report : JSON.stringify(report));
  return dir;
}

async function runAction(dir, inputs = {}, options = {}) {
  const logs = [];
  const env = {
    GITHUB_WORKSPACE: dir,
    GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
    GITHUB_OUTPUT: join(dir, 'output.txt'),
    INVESTIGATOR_ACTION_REPORT: 'results.json',
    ...inputs,
  };
  const exitCode = await main({ env, log: (line) => logs.push(line), requestTimeoutMs: 2000, totalTimeoutMs: 4000, ...options });
  const read = (path) => readFile(path, 'utf8').catch(() => null);
  const out = inputs.INVESTIGATOR_ACTION_OUTPUT_DIR ?? 'investigator-report';
  const [markdown, json, summary, outputText] = await Promise.all([
    read(join(dir, out, 'report.md')), read(join(dir, out, 'report.json')), read(env.GITHUB_STEP_SUMMARY), read(env.GITHUB_OUTPUT),
  ]);
  const outputs = Object.fromEntries((outputText ?? '').split('\n').filter(Boolean).map((line) => {
    const at = line.indexOf('=');
    return [line.slice(0, at), line.slice(at + 1)];
  }));
  return { exitCode, logs, markdown, json: json === null ? null : JSON.parse(json), jsonText: json, summary, outputs };
}

// Replaces fetch for one test. `handler(n, body, init)` returns the Response for request n (1-based).
const REAL_FETCH = globalThis.fetch;

function stubFetch(t, handler) {
  // Always restore the real one: a test may stub several times.
  const original = REAL_FETCH;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(calls.length, JSON.parse(init.body), init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const chat = (answer) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
const itemIds = () => fromPlaywright(playwrightReport()).bundle.items.map((item) => item.id);
const oneGroup = (hypothesis = 'The total is computed wrongly.') => ({
  groups: [{ ids: itemIds(), cause: 'product', hypothesis, evidence: ['Received: "41"'], nextCheck: 'Check the cart API.' }],
});
// Set explicitly so the tests do not depend on the action's defaults.
const ENDPOINT = { INVESTIGATOR_ACTION_MODEL: 'example-model', INVESTIGATOR_ACTION_BASE_URL: 'https://model.example.test/v1' };
const MODEL = { ...ENDPOINT, INVESTIGATOR_ACTION_API_KEY: API_KEY };

// No untrusted text may sit outside a code span, and nothing secret anywhere.
function assertSafe(result) {
  for (const text of [result.markdown, result.jsonText, result.summary, result.logs.join('\n'), JSON.stringify(result.outputs)]) {
    for (const leak of [TOKEN, 'hunter2secret', 'abcdefghijklmnop123', API_KEY, 'etc/passwd', 'QkFTRTY0QlVGRkVS']) {
      assert(!text.includes(leak), `leaked ${leak}`);
    }
  }
  const bare = result.markdown.split('\n').map((line) => line.replace(/`[^`]*`/g, ''));
  for (const line of bare) {
    assert(!/octocat|<img|::error|Injected/.test(line), `unescaped text: ${line}`);
    assert(!line.includes('`'), 'unbalanced code span');
  }
}

test('rules mode needs no key, sends nothing and preserves the outcome', async (t) => {
  const calls = stubFetch(t, () => assert.fail('rules mode must not call the network'));
  const result = await runAction(await workspace(t));
  assert.equal(result.exitCode, 0);
  assert.equal(calls.length, 0);
  assert.equal(result.outputs.engine, 'rules');
  assert.equal(result.outputs['requested-mode'], 'rules');
  assert.equal(result.outputs.fallback, '');
  assert.equal(result.outputs.outcome, 'failed');
  assert.deepEqual([result.outputs.failed, result.outputs.flaky, result.outputs.passed, result.outputs.skipped, result.outputs['global-errors']], ['4', '1', '1', '1', '1']);
  assert.equal(Number(result.outputs.groups), result.json.groups.length);
  assert(result.outputs['report-md'].endsWith('report.md'));
  assert.equal(result.summary, `${result.markdown}\n`);
  assert.equal(result.json.action.model, null);
  assert.equal(result.json.tests.length, 6);
  assert.deepEqual(result.json.groups.flatMap((group) => group.ids).sort(), itemIds().sort());
  assert.match(result.markdown, /Playwright report.*failed/);
  assert.match(result.markdown, /timed out/);
  assertSafe(result);
});

test('a report with no failures yields engine none and outcome passed', async (t) => {
  const calls = stubFetch(t, () => assert.fail('nothing to send'));
  const report = { suites: [{ title: 'a', specs: [spec('ok', [run1('chromium', 'expected', [attempt('passed')])])] }] };
  const result = await runAction(await workspace(t, report), { ...MODEL, INVESTIGATOR_ACTION_MODE: 'model' });
  assert.equal(result.exitCode, 0);
  assert.equal(calls.length, 0);
  assert.equal(result.outputs.engine, 'none');
  assert.equal(result.outputs.outcome, 'passed');
  assert.match(result.markdown, /No failed or flaky tests/);
});

test('model mode sends one request with the supplied key and escapes the answer', async (t) => {
  const calls = stubFetch(t, () => chat(oneGroup('Totals are wrong, ask @octocat <img src=x> ::error::x')));
  const result = await runAction(await workspace(t), { ...MODEL, INVESTIGATOR_ACTION_MODE: 'model', INVESTIGATOR_ACTION_OUTPUT_DIR: 'out/nested' });
  assert.equal(result.exitCode, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://model.example.test/v1/chat/completions');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${API_KEY}`);
  const sent = calls[0].init.body;
  assert.equal(JSON.parse(sent).model, 'example-model');
  for (const leak of [TOKEN, 'hunter2secret', 'etc/passwd', API_KEY]) assert(!sent.includes(leak), `sent ${leak}`);
  assert.equal(result.outputs.engine, 'model');
  assert.equal(result.outputs.fallback, '');
  assert.equal(result.json.action.model, 'example-model');
  assert.equal(result.json.groups.length, 1);
  assertSafe(result);
});

test('agent mode runs the bounded loop over report text', async (t) => {
  const ids = itemIds();
  const calls = stubFetch(t, (n, body) => {
    if (n === 1) return chat({ calls: [{ id: ids[0], tool: 'error', reason: 'read the assertion' }] });
    assert.match(body.messages[0].content, /TOOL RESULTS \(round 1/);
    assert.equal(typeof body.messages[0].content, 'string'); // text only, no images
    return chat(oneGroup());
  });
  const result = await runAction(await workspace(t), { ...MODEL, INVESTIGATOR_ACTION_MODE: 'agent' });
  assert.equal(result.exitCode, 0);
  assert.equal(calls.length, 2);
  assert.equal(result.outputs.engine, 'agent');
  assert.equal(result.json.action.agentReads, 1);
  assert.deepEqual(result.json.agentSteps, [{ round: 1, id: ids[0], tool: 'error', reason: 'read the assertion' }]);
  assertSafe(result);
});

test('a failing provider falls back to labelled rules without leaking its reply', async (t) => {
  const cases = [
    [() => new Response('provider detail PROVIDER-SECRET-TEXT', { status: 401 }), 'provider-http-401'],
    [() => new Response('<html>PROVIDER-SECRET-TEXT</html>', { status: 200 }), 'invalid-model-answer'],
    [() => chat({ groups: [] }), 'invalid-model-answer'],
    [() => chat({ groups: [{ ids: ['PROVIDER-SECRET-TEXT'], cause: 'product', hypothesis: 'h', evidence: ['e'], nextCheck: 'n' }] }), 'invalid-model-answer'],
    [() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/PROVIDER-SECRET-TEXT' } }), 'provider-redirect'],
    [() => { throw new Error('connect failed to PROVIDER-SECRET-TEXT'); }, 'network-error'],
  ];
  for (const mode of ['model', 'agent']) {
    for (const [handler, reason] of cases) {
      stubFetch(t, handler);
      const result = await runAction(await workspace(t), { ...MODEL, INVESTIGATOR_ACTION_MODE: mode });
      assert.equal(result.exitCode, 0);
      assert.equal(result.outputs.engine, 'rules');
      assert.equal(result.outputs['requested-mode'], mode);
      assert.equal(result.outputs.fallback, reason);
      assert.equal(result.outputs.outcome, 'failed');
      assert.equal(result.json.action.model, null);
      assert.match(result.markdown, /\*\*Fallback:\*\*/);
      assert(result.logs.some((line) => line.startsWith('::warning::')));
      const all = [result.markdown, result.jsonText, result.logs.join('\n'), JSON.stringify(result.outputs)].join('\n');
      assert(!all.includes('PROVIDER-SECRET-TEXT'));
      assertSafe(result);
    }
  }
});

test('a slow provider ends in a timeout fallback', async (t) => {
  stubFetch(t, (n, body, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const result = await runAction(await workspace(t), { ...MODEL, INVESTIGATOR_ACTION_MODE: 'model' }, { requestTimeoutMs: 40, totalTimeoutMs: 2000 });
  assert.equal(result.outputs.engine, 'rules');
  assert.equal(result.outputs.fallback, 'timeout');
});

test('no request is sent without a key, with a bad endpoint or over the size limit', async (t) => {
  const calls = stubFetch(t, () => assert.fail('must not call the network'));
  const tooMany = { suites: [{ title: 'big', specs: Array.from({ length: 30 }, (_, index) => spec(`t${index}`, [run1('chromium', 'unexpected', [failed('boom')])])) }] };
  const cases = [
    [undefined, { ...ENDPOINT, INVESTIGATOR_ACTION_MODE: 'model', GITHUB_TOKEN: 'ghs_must_not_be_used_000000000000' }, 'missing-api-key'],
    [undefined, { ...MODEL, INVESTIGATOR_ACTION_MODE: 'agent', INVESTIGATOR_ACTION_BASE_URL: 'http://models.example/v1' }, 'invalid-configuration'],
    [undefined, { ...MODEL, INVESTIGATOR_ACTION_MODE: 'model', INVESTIGATOR_ACTION_BASE_URL: 'https://user:pw@models.example/v1' }, 'invalid-configuration'],
    [undefined, { ...MODEL, INVESTIGATOR_ACTION_MODE: 'model', INVESTIGATOR_ACTION_MODEL: 'bad model\nname' }, 'invalid-configuration'],
    [tooMany, { ...MODEL, INVESTIGATOR_ACTION_MODE: 'agent' }, 'input-over-limit'],
  ];
  for (const [report, inputs, reason] of cases) {
    const result = await runAction(await workspace(t, report), inputs);
    assert.equal(result.exitCode, 0);
    assert.equal(result.outputs.engine, 'rules');
    assert.equal(result.outputs.fallback, reason);
  }
  assert.equal(calls.length, 0);
});

test('bad inputs stop the action with a fixed message and write nothing outside the workspace', async (t) => {
  const outside = await workspace(t);
  const cases = [
    [undefined, { INVESTIGATOR_ACTION_MODE: 'shell' }, /mode/],
    [undefined, { INVESTIGATOR_ACTION_REPORT: '' }, /"report" is required/],
    [undefined, { INVESTIGATOR_ACTION_REPORT: 'missing.json' }, /Cannot read the report file/],
    [undefined, { INVESTIGATOR_ACTION_REPORT: join(outside, 'results.json') }, /inside the workspace/],
    [undefined, { INVESTIGATOR_ACTION_REPORT: '.' }, /inside the workspace/],
    [undefined, { INVESTIGATOR_ACTION_REPORT: 'results.json\nengine=model' }, /not a valid path/],
    [undefined, { INVESTIGATOR_ACTION_OUTPUT_DIR: '../escaped-report' }, /"output-dir"/],
    ['{ not json ::set-output name=x::y', {}, /not valid JSON/],
    [{ hello: 'world' }, {}, /not a Playwright JSON report/],
  ];
  for (const [report, inputs, message] of cases) {
    const result = await runAction(await workspace(t, report), inputs);
    assert.equal(result.exitCode, 1);
    assert.equal(result.logs.length, 1);
    assert.match(result.logs[0], /^::error::AI Test Failure Investigator: /);
    assert.match(result.logs[0], message);
    assert(!result.logs[0].includes('set-output'));
    assert.equal(result.markdown, null);
    assert.equal(result.summary, null);
    assert.deepEqual(result.outputs, {});
  }
});
test('a resolved locator with a different value is not a missing element', async t => {
  const message = 'Error: expect(locator).toHaveText(expected) failed\nExpected: "$128.00"\nReceived: "$140.00"\n - waiting for getByTestId("total")\n - 5 × locator resolved to <span>$140.00</span>';
  const failed = {status:'failed',error:{message,stack:message}};
  const report = {suites:[{specs:[{title:'invoice',tests:[{status:'unexpected',results:[failed,failed]}]}]}]};
  const result = await runAction(await workspace(t,report));
  assert.equal(result.json.groups[0].cause,'unknown');
  assert.deepEqual(result.json.tests[0].attempts,['fail','fail']);
  assert.match(result.markdown,/Received: "\$140.00"/);
  assert.doesNotMatch(result.markdown,/not found/);
});

test('schema-guided agent requires an inspection and then a validated answer', async t => {
  const id = itemIds()[0];
  const calls = stubFetch(t, n => n === 1 ? chat({calls:[{id,tool:'error',reason:'Check observed values'}]}) : chat(oneGroup()));
  const result = await runAction(await workspace(t), { INVESTIGATOR_ACTION_MODE:'agent', INVESTIGATOR_ACTION_STRUCTURED:'true' });
  assert.equal(result.outputs.engine,'agent');
  assert.equal(result.json.action.agentReads,1);
  assert.deepEqual(calls.map(c=>JSON.parse(c.init.body).response_format.json_schema.name),['inspect','diagnose']);
  assertSafe(result);
});

test('schema-guided direct mode still rejects invented IDs', async t => {
  stubFetch(t, () => {
    const reply=oneGroup();
    reply.groups[0].ids = ['bogus'];
    return chat(reply);
  });
  const result = await runAction(await workspace(t), { INVESTIGATOR_ACTION_MODE:'model', INVESTIGATOR_ACTION_STRUCTURED:'true' });
  assert.equal(result.outputs.engine,'rules');
  assert.equal(result.outputs.fallback,'invalid-model-answer');
});
