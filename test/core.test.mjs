import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { prompt, rules, validateBundle, validateResponse } from '../core/investigate.mjs';
import { generate } from '../core/live.mjs';
import { score } from '../core/score.mjs';

const item = (id, extra = {}) => ({
  id, title: `library case ${id}`, error: '', stack: '', code: '',
  steps: [], network: [], console: [], attempts: ['fail', 'fail', 'fail'], ...extra,
});

const bundle = {
  schema: 1,
  items: [
    item('a', { error: 'Expected loan saved', network: ['POST /api/loans/41 -> 500'] }),
    item('b', { error: 'Expected receipt visible', network: ['POST /api/loans/97 -> 500'], attempts: ['fail', 'pass', 'fail'] }),
    item('c', { error: 'connect ECONNREFUSED 127.0.0.1:5999' }),
    item('d', { error: "Timeout 5000ms exceeded waiting for locator('#renew-old')" }),
  ],
};

const key = {
  cases: [
    { id: 'k1', cause: 'product', summary: 'loan save fails', ids: ['a', 'b'] },
    { id: 'k2', cause: 'infrastructure', summary: 'service down', ids: ['c'] },
    { id: 'k3', cause: 'test', summary: 'old selector', ids: ['d'] },
  ],
};

const group = (ids, cause = 'unknown') => ({ ids, cause, hypothesis: 'h', evidence: ['e'], nextCheck: 'n' });
const answer = { groups: [group(['a', 'b', 'c', 'd'])] };

test('validateBundle rejects contract violations', () => {
  assert.equal(validateBundle(bundle), bundle);
  const first = bundle.items[0];
  const bad = [
    null,
    { schema: 2, items: [] },
    { schema: 1, items: [], extra: 1 },
    { schema: 1, items: [{ ...first, label: 'x' }] },
    { schema: 1, items: [first, first] },
    { schema: 1, items: [{ ...first, id: ' ' }] },
    { schema: 1, items: [{ ...first, attempts: [] }] },
    { schema: 1, items: [{ ...first, attempts: ['flaky'] }] },
    { schema: 1, items: [{ ...first, steps: [1] }] },
    { schema: 1, items: new Array(1) },
  ];
  for (const value of bad) assert.throws(() => validateBundle(value), TypeError);
});

test('validateResponse requires each id exactly once and no extra fields', () => {
  assert.equal(validateResponse(bundle, answer), answer);
  const all = ['a', 'b', 'c', 'd'];
  const bad = [
    { groups: [group(['a'])] },
    { groups: [group([...all, 'a'])] },
    { groups: [group([...all, 'z'])] },
    { groups: [group(all), group([])] },
    { groups: [group(all, 'flaky')] },
    { groups: [{ ...group(all), confidence: 1 }] },
    { groups: [{ ...group(all), evidence: [] }] },
    { groups: [group(all)], note: '' },
  ];
  for (const value of bad) assert.throws(() => validateResponse(bundle, value), TypeError);
});

test('rules groups by observed symptoms, deterministically', () => {
  const result = rules(bundle);
  assert.deepEqual(result.groups.map((g) => [g.ids, g.cause]), [
    [['a', 'b'], 'product'], [['c'], 'infrastructure'], [['d'], 'test'],
  ]);
  assert.deepEqual(rules(bundle), result);
  assert.ok(result.groups[0].evidence.some((line) => line.includes('/api/loans/41')));
});

test('rules does not classify by repeatability', () => {
  const vague = (id, attempts) => item(id, { error: 'something odd', attempts });
  const result = rules({ schema: 1, items: [vague('x', ['fail', 'fail']), vague('y', ['fail', 'pass'])] });
  assert.deepEqual(result.groups.map((g) => [g.ids, g.cause]), [[['x', 'y'], 'unknown']]);
});

test('rules keeps different endpoints apart and ignores durations', () => {
  const result = rules({
    schema: 1,
    items: [
      item('p', { network: ['GET /api/books 500'] }),
      item('q', { network: ['GET /api/members 500'] }),
      item('r', { network: ['GET /api/shelves 200 512 ms'] }),
    ],
  });
  assert.equal(result.groups.length, 3);
  assert.equal(result.groups[2].cause, 'unknown');
});

test('rules handles an empty bundle', () => {
  assert.deepEqual(rules({ schema: 1, items: [] }), { groups: [] });
});

test('prompt embeds the validated evidence only', () => {
  const text = prompt(bundle);
  assert.ok(text.endsWith(JSON.stringify(bundle)));
  assert.match(text, /untrusted data/);
  assert.throws(() => prompt({ ...bundle, key }), TypeError);
});

test('score counts defects and item pairs', () => {
  const perfect = score(bundle, key, rules(bundle));
  assert.deepEqual([perfect.correct, perfect.total, perfect.accuracy, perfect.pairF1], [3, 3, 1, 1]);

  const merged = score(bundle, key, answer);
  assert.deepEqual([merged.correct, merged.tp, merged.fp, merged.fn], [0, 1, 5, 0]);
  assert.equal(merged.pairPrecision, 1 / 6);
  assert.equal(merged.pairRecall, 1);

  // One wrong item spoils its whole case.
  const partial = score(bundle, key, {
    groups: [group(['a'], 'product'), group(['b'], 'test'), group(['c'], 'infrastructure'), group(['d'], 'test')],
  });
  assert.deepEqual([partial.correct, partial.pairPrecision, partial.pairRecall, partial.pairF1], [2, 1, 0, 0]);
  assert.deepEqual(partial.byCause.product, { correct: 0, total: 1, accuracy: 0 });
});

test('score verifies the key strictly', () => {
  const [first, second, third] = key.cases;
  const bad = [
    { cases: [] },
    { cases: [first, second] },
    { cases: [first, second, { ...third, cause: 'unknown' }] },
    { cases: [first, second, { ...third, ids: ['d', 'a'] }] },
    { cases: [first, second, { ...third, ids: ['z'] }] },
    { cases: [first, second, { ...third, id: 'k1' }] },
    { cases: [first, second, { ...third, note: 'x' }] },
  ];
  for (const value of bad) assert.throws(() => score(bundle, value, answer), TypeError);
});

async function stub(t, handler) {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => handler(request, response, body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    INVESTIGATOR_BASE_URL: `http://127.0.0.1:${server.address().port}/v1/`,
    INVESTIGATOR_MODEL: 'stub-model',
  };
}

const completion = (content, extra = {}) => JSON.stringify({ choices: [{ message: { content }, ...extra }] });

test('generate posts the prompt and returns the validated answer', async (t) => {
  const seen = [];
  const env = await stub(t, (request, response, body) => {
    seen.push({ method: request.method, url: request.url, auth: request.headers.authorization, body: JSON.parse(body) });
    response.end(completion(`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``));
  });
  assert.deepEqual(await generate(bundle, { env }), answer);
  await generate(bundle, { env: { ...env, INVESTIGATOR_API_KEY: 'local-test-key' } });
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, '/v1/chat/completions');
  assert.equal(seen[0].auth, undefined);
  assert.equal(seen[0].body.model, 'stub-model');
  assert.equal(seen[0].body.messages[0].content, prompt(bundle));
  assert.equal(seen[1].auth, 'Bearer local-test-key');
});

test('generate reports failures without leaking provider text', async (t) => {
  const cases = [
    [(response) => { response.statusCode = 401; response.end('SECRET'); }, /HTTP 401/],
    [(response) => { response.writeHead(307, { location: 'http://127.0.0.1:1/' }); response.end(); }, /redirect/],
    [(response) => response.end('SECRET'), /invalid JSON/],
    [(response) => response.end(completion('SECRET')), /not strict JSON/],
    [(response) => response.end(completion('{"groups":[]}')), /contract/],
    [(response) => response.end(completion('{', { finish_reason: 'length' })), /truncated/],
    [(response) => response.end('{}'), /no message content/],
  ];
  for (const [reply, expected] of cases) {
    const env = await stub(t, (request, response) => reply(response));
    await assert.rejects(generate(bundle, { env }), (error) => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /SECRET/);
      return true;
    });
  }
});

test('generate bounds the request time', async (t) => {
  const env = await stub(t, () => {});
  await assert.rejects(generate(bundle, { env, timeoutMs: 100 }), /timed out/);
});

test('generate rejects unsafe configuration before sending', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('must not be called'); });
  const base = { INVESTIGATOR_MODEL: 'm', INVESTIGATOR_API_KEY: 'k' };
  const bad = [
    [{}, /INVESTIGATOR_MODEL/],
    [{ ...base, INVESTIGATOR_BASE_URL: 'http://models.example.test/v1' }, /plaintext/],
    [{ ...base, INVESTIGATOR_BASE_URL: 'http://127.example.test/v1' }, /plaintext/],
    [{ ...base, INVESTIGATOR_BASE_URL: 'ftp://127.0.0.1/v1' }, /http or https/],
    [{ ...base, INVESTIGATOR_BASE_URL: 'https://user:pass@models.example.test/v1' }, /credentials/],
    [{ ...base, INVESTIGATOR_API_KEY: 'two\nlines' }, /invalid characters/],
  ];
  for (const [env, expected] of bad) await assert.rejects(generate(bundle, { env }), expected);
  assert.equal(fetchMock.mock.callCount(), 0);
});
