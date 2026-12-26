// Offline tests of the RAG CLI. Retrieval and the protocol are stubbed, and a local HTTP server stands in for the model.
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { main } from '../rag/live.mjs';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../rag/live.mjs', import.meta.url));
const MARKER = 'private-marker-7f3a';

const input = (id, line) => ({ id, step: 'Run tests', diagnostic: [line], context: ['near the failure'], environment: ['node 22'] });
const QUERY = { repo: 'example/app', failedAt: '2026-12-20T10:00:00Z', input: input('aaaaaaaaaa', 'TypeError: render is not a function') };
const HISTORY = [
  { repo: 'example/app', resolvedAt: '2026-12-01T10:00:00Z', input: input('bbbbbbbbbb', 'TypeError: hydrate is not a function'), fix: 'Guard the callback.' },
  { repo: 'example/lib', resolvedAt: '2026-11-15T08:30:00Z', input: input('cccccccccc', 'ENOSPC: no space left on device'), fix: 'Clean the runner cache.' },
];

// Stand-ins with the contract of rag/retrieve.mjs.
const stubs = (seen = {}) => ({
  retrieve(query, history) {
    Object.assign(seen, { query, history });
    return [{ id: history[0].input.id, score: 0.5, terms: ['typeerror', 'function'] }];
  },
  contextFor(hits, history) {
    return hits.map(({ id }) => {
      const entry = history.find((item) => item.input.id === id);
      return { id, diagnostic: entry.input.diagnostic, fix: entry.fix };
    });
  },
});

async function files(t, query = QUERY, history = HISTORY) {
  const dir = await mkdtemp(join(tmpdir(), 'rag-live-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const body = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  await writeFile(join(dir, 'query.json'), body(query));
  await writeFile(join(dir, 'history.json'), body(history));
  return [join(dir, 'query.json'), join(dir, 'history.json')];
}

function sink() {
  const lines = { out: [], err: [] };
  return { lines, out: (line) => lines.out.push(line), err: (line) => lines.err.push(line) };
}

const completion = (content) => JSON.stringify({ choices: [{ message: { content } }] });

async function provider(t, respond) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, body });
    respond(res);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, requests, env: { INVESTIGATOR_MODEL: 'test-stub', INVESTIGATOR_BASE_URL: `${base}/v1` } };
}

// A protocol stand-in that makes one model call and returns the shape of diagnoseCI.
const oneCall = async (incident, context, ask) => ({ response: await ask(JSON.stringify({ incident, context }), []), steps: [] });

test('usage errors exit with 2 before anything is read', async () => {
  for (const args of [[], ['q.json'], ['q.json', 'h.json', 'extra.json'], ['q.json', 'h.json', '--verbose'], ['q.json', 'h.json', '--live', '--live'], ['', 'h.json']]) {
    const io = sink();
    assert.equal(await main(args, io), 2);
    assert.deepEqual(io.lines, { out: [], err: ['Usage: node rag/live.mjs <query.json> <history.json> [--live]'] });
  }
});

test('the command line prints usage and sets exit code 2', async () => {
  await assert.rejects(run(process.execPath, [CLI]), (error) => {
    assert.equal(error.code, 2);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /^Usage: node rag\/live\.mjs/);
    return true;
  });
});

test('the default run previews the retrieved context without a model', async (t) => {
  const io = sink();
  const seen = {};
  const forbidden = () => { throw new Error('must not be called'); };
  // No model settings: the preview must not need them.
  const code = await main(await files(t), { ...io, ...stubs(seen), env: {}, ask: forbidden, runRag: forbidden });
  assert.deepEqual(io.lines.err, []);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(io.lines.out[0]), {
    mode: 'preview',
    query: { id: 'aaaaaaaaaa', repo: 'example/app', failedAt: '2026-12-20T10:00:00Z' },
    hits: [{ id: 'bbbbbbbbbb', score: 0.5, terms: ['typeerror', 'function'] }],
    context: [{ id: 'bbbbbbbbbb', diagnostic: ['TypeError: hydrate is not a function'], fix: 'Guard the callback.' }],
  });
  assert.deepEqual(seen.query, QUERY);
  assert.deepEqual(seen.history, HISTORY);
});

test('a byte order mark and --live before the paths are accepted', async (t) => {
  const io = sink();
  const args = await files(t, `${String.fromCharCode(0xfeff)}${JSON.stringify(QUERY)}`);
  const code = await main(['--live', ...args], { ...io, ...stubs(), ask: async () => ({ ok: true }), runRag: oneCall });
  assert.deepEqual(io.lines.err, []);
  assert.equal(code, 0);
  assert.equal(JSON.parse(io.lines.out[0]).mode, 'live');
});

test('input errors are clear and never quote the input', async (t) => {
  const change = (edit) => { const copy = structuredClone(QUERY); edit(copy); return copy; };
  const entry = (edit) => { const copy = structuredClone(HISTORY); edit(copy); return copy; };
  const cases = [
    [`{"repo":"${MARKER}"`, HISTORY, 'The query file is not valid JSON'],
    [QUERY, `[${MARKER}`, 'The history file is not valid JSON'],
    [[QUERY], HISTORY, 'query: expected an object'],
    [{ ...QUERY, note: MARKER }, HISTORY, 'query: expected exactly the fields repo, failedAt, input'],
    [change((q) => { q.repo = ' '; }), HISTORY, 'query.repo: expected non-empty text'],
    [change((q) => { q.failedAt = MARKER; }), HISTORY, 'query.failedAt: expected an ISO 8601 timestamp such as 2026-01-31T12:00:00Z'],
    [change((q) => { q.input.id = MARKER; }), HISTORY, 'query.input.id: expected 10 lowercase hex characters'],
    [change((q) => { q.input.extra = MARKER; }), HISTORY, 'query.input: expected exactly the fields id, step, diagnostic, context, environment'],
    [change((q) => { q.input.context = [MARKER, 1]; }), HISTORY, 'query.input.context: expected an array of strings'],
    [change((q) => { q.input.diagnostic = [' ']; }), HISTORY, 'query.input.diagnostic: must not be empty'],
    [QUERY, { items: HISTORY }, 'history: expected an array'],
    [QUERY, entry((h) => { delete h[1].fix; }), 'history[1]: expected exactly the fields repo, resolvedAt, input, fix'],
    [QUERY, entry((h) => { h[1].fix = ''; }), 'history[1].fix: expected non-empty text'],
    [QUERY, entry((h) => { h[0].resolvedAt = '2026-12-01'; }), 'history[0].resolvedAt: expected an ISO 8601 timestamp such as 2026-01-31T12:00:00Z'],
    [QUERY, entry((h) => { h[1].input.step = ''; }), 'history[1].input.step: expected non-empty text'],
    [QUERY, entry((h) => { h[1].input.id = h[0].input.id; }), 'history[1].input.id: duplicates an earlier entry'],
    [`"${MARKER.repeat(20_000)}"`, HISTORY, 'The query file is larger than 262144 bytes'],
  ];
  for (const [query, history, message] of cases) {
    const io = sink();
    const called = () => { throw new Error('retrieval must not run on invalid input'); };
    assert.equal(await main(await files(t, query, history), { ...io, retrieve: called, contextFor: called }), 1, message);
    assert.deepEqual(io.lines, { out: [], err: [`RAG diagnosis failed: ${message}`] });
  }
});

test('a missing file or a directory is reported without its path', async (t) => {
  const [query, history] = await files(t);
  for (const [args, message] of [
    [[join(tmpdir(), MARKER, 'missing.json'), history], 'Cannot read the query file'],
    [[query, join(tmpdir(), MARKER, 'missing.json')], 'Cannot read the history file'],
  ]) {
    const io = sink();
    assert.equal(await main(args, { ...io, ...stubs() }), 1);
    assert.deepEqual(io.lines, { out: [], err: [`RAG diagnosis failed: ${message}`] });
  }
  const io = sink();
  assert.equal(await main([tmpdir(), history], { ...io, ...stubs() }), 1);
  assert.doesNotMatch(io.lines.err[0], /[\\/]/);
});

test('a broken retrieval result is rejected', async (t) => {
  const args = await files(t);
  const good = stubs();
  const broken = [
    { retrieve: () => { throw new Error(MARKER); }, contextFor: good.contextFor, message: 'Retrieval failed' },
    { retrieve: () => ({ id: 'bbbbbbbbbb' }), contextFor: good.contextFor, message: 'Retrieval returned an unexpected result' },
    { retrieve: () => [{ id: 'dddddddddd', score: 1, terms: [] }], contextFor: () => [], message: 'Retrieval returned an unexpected result' },
    { retrieve: good.retrieve, contextFor: () => [{ id: 'dddddddddd', diagnostic: [], fix: MARKER }], message: 'Retrieval returned an unexpected result' },
  ];
  for (const { message, ...deps } of broken) {
    const io = sink();
    assert.equal(await main(args, { ...io, ...deps }), 1);
    assert.deepEqual(io.lines, { out: [], err: [`RAG diagnosis failed: ${message}`] });
  }
});

test('--live passes the incident, the context and ask to the protocol', async (t) => {
  const io = sink();
  const calls = [];
  const answer = { groups: [{ ids: ['aaaaaaaaaa'], cause: 'product', hypothesis: 'h', evidence: ['e'], nextCheck: 'n' }] };
  const runRag = async (incident, context, ask) => {
    calls.push({ incident, context });
    return { response: await ask('prompt', []), steps: [] };
  };
  const code = await main([...await files(t), '--live'], { ...io, ...stubs(), runRag, ask: async () => answer });
  assert.deepEqual(io.lines.err, []);
  assert.equal(code, 0);
  assert.deepEqual(calls, [{
    incident: QUERY.input,
    context: [{ id: 'bbbbbbbbbb', diagnostic: ['TypeError: hydrate is not a function'], fix: 'Guard the callback.' }],
  }]);
  const printed = JSON.parse(io.lines.out[0]);
  assert.equal(printed.mode, 'live');
  assert.equal(printed.hits.length, 1);
  assert.deepEqual(printed.run, { response: answer, steps: [] });
});

test('--live sends one request to the configured endpoint', async (t) => {
  const { env, requests } = await provider(t, (res) => res.end(completion('{"groups":[]}')));
  const io = sink();
  const code = await main([...await files(t), '--live'], { ...io, ...stubs(), env, runRag: oneCall });
  assert.deepEqual(io.lines.err, []);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(io.lines.out[0]).run, { response: { groups: [] }, steps: [] });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/v1/chat/completions');
  const { model, messages } = JSON.parse(requests[0].body);
  assert.equal(model, 'test-stub');
  assert.match(messages[0].content, /Guard the callback\./);
});

test('--live needs model settings and reports them before retrieval', async (t) => {
  const called = () => { throw new Error('retrieval must not run without settings'); };
  for (const [env, message] of [
    [{}, 'INVESTIGATOR_MODEL is required'],
    [{ INVESTIGATOR_MODEL: 'm', INVESTIGATOR_BASE_URL: 'http://model.example.test/v1' }, 'INVESTIGATOR_BASE_URL must use https outside loopback'],
  ]) {
    const io = sink();
    assert.equal(await main([...await files(t), '--live'], { ...io, env, retrieve: called, contextFor: called, runRag: oneCall }), 1);
    assert.deepEqual(io.lines, { out: [], err: [`RAG diagnosis failed: ${message}`] });
  }
});

test('provider errors, redirects and timeouts are reported without provider text', async (t) => {
  const failing = await provider(t, (res) => { res.statusCode = 500; res.end(MARKER); });
  let io = sink();
  assert.equal(await main([...await files(t), '--live'], { ...io, ...stubs(), env: failing.env, runRag: oneCall }), 1);
  assert.deepEqual(io.lines, { out: [], err: ['RAG diagnosis failed: Model provider returned HTTP 500'] });

  const target = await provider(t, (res) => res.end(completion('{"groups":[]}')));
  const redirecting = await provider(t, (res) => { res.writeHead(302, { location: `${target.base}/v1/chat/completions` }); res.end(MARKER); });
  io = sink();
  assert.equal(await main([...await files(t), '--live'], { ...io, ...stubs(), env: redirecting.env, runRag: oneCall }), 1);
  assert.deepEqual(io.lines, { out: [], err: ['RAG diagnosis failed: Model provider attempted a redirect, which is not followed'] });
  assert.equal(target.requests.length, 0);

  const silent = await provider(t, () => {});
  io = sink();
  assert.equal(await main([...await files(t), '--live'], { ...io, ...stubs(), env: silent.env, timeoutMs: 100, runRag: oneCall }), 1);
  assert.deepEqual(io.lines, { out: [], err: ['RAG diagnosis failed: Model request timed out after 100 ms'] });
});

test('an answer the protocol rejects is not printed', async (t) => {
  const io = sink();
  const runRag = async (incident, context, ask) => { throw new Error(`rejected: ${JSON.stringify(await ask('prompt', []))}`); };
  const code = await main([...await files(t), '--live'], { ...io, ...stubs(), runRag, ask: async () => ({ note: MARKER }) });
  assert.equal(code, 1);
  assert.deepEqual(io.lines, { out: [], err: ['RAG diagnosis failed: The model did not return a valid diagnosis'] });
});

test('a failing injected ask gets a generic message', async (t) => {
  const io = sink();
  const ask = async () => { throw new Error(MARKER); };
  assert.equal(await main([...await files(t), '--live'], { ...io, ...stubs(), runRag: oneCall, ask }), 1);
  assert.deepEqual(io.lines, { out: [], err: ['RAG diagnosis failed: Model request failed'] });
});

test('real retrieval and protocol send only earlier examples from another project', async t => {
  const prior = { ...HISTORY[1], input:input('cccccccccc','TypeError: render is not callable'), fix:'Corrected the export.' };
  const future = { ...prior, resolvedAt:QUERY.failedAt, input:input('dddddddddd','TypeError: render is not public'), fix:'Future data.' };
  const paths = await files(t, QUERY, [prior, future, HISTORY[0]]);
  const group = { ids:[QUERY.input.id], cause:'unknown', hypothesis:'Missing binding', evidence:QUERY.input.diagnostic, nextCheck:'Check export type' };
  const api = await provider(t, res => res.end(completion(JSON.stringify({groups:[group]}))));
  const io = sink();
  assert.equal(await main([...paths,'--live'], {env:api.env,...io}),0);
  assert.equal(api.requests.length,1);
  const body = api.requests[0].body;
  assert(body.includes(prior.fix));
  assert(!body.includes(future.fix));
  assert(!body.includes(HISTORY[0].fix));
  assert.deepEqual(JSON.parse(io.lines.out[0]).run.response.groups,[group]);
});
