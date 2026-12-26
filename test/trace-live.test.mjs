// A local HTTP server stands in for the model. The integration test exercises the real engine.
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createAsk, load, main } from '../trace/live.mjs';

const run = promisify(execFile);
const IDS = ['aaaaaaaaaa', 'bbbbbbbbbbbb'];
const png = (marker) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(marker)]);
const screen = (id) => png(id).toString('base64');
const bundle = {
  schema: 1,
  items: IDS.map((id) => ({
    id, title: 't', error: 'e', stack: '', code: '', steps: [], network: [], console: [], attempts: ['fail'],
  })),
};
const signal = (id) => ({ actions: [`click ${id}`], network: [], console: [], dom: ['<main>'] });
const signals = Object.fromEntries(IDS.map((id) => [id, signal(id)]));

// Writes the three CLI inputs and returns them as arguments.
async function inputs(t, { evidence = bundle, traces = signals } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'trace-live-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const text = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  await writeFile(join(dir, 'evidence.json'), text(evidence));
  await writeFile(join(dir, 'traces.json'), text(traces));
  for (const id of IDS) await writeFile(join(dir, `${id}.png`), png(id));
  return { dir, args: [join(dir, 'evidence.json'), join(dir, 'traces.json'), dir] };
}

const completion = (content, extra = {}) => JSON.stringify({ choices: [{ message: { content }, ...extra }] });

async function provider(t, respond = (res) => res.end(completion('{"ok":true}'))) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, authorization: req.headers.authorization, body: JSON.parse(body) });
    respond(res);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const env = {
    INVESTIGATOR_MODEL: 'test-stub',
    INVESTIGATOR_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
  };
  return { env, requests };
}

function sink() {
  const lines = { out: [], err: [] };
  return { lines, out: (line) => lines.out.push(line), err: (line) => lines.err.push(line) };
}

test('ask sends the text and every requested image with its label', async (t) => {
  const { env, requests } = await provider(t);
  const ask = createAsk({ env: { ...env, INVESTIGATOR_API_KEY: 'stub-key' } });
  assert.deepEqual(await ask('look', IDS.map((id) => ({ id, base64: screen(id) }))), { ok: true });
  assert.deepEqual(await ask('text only'), { ok: true });

  assert.equal(requests[0].path, '/v1/chat/completions');
  assert.equal(requests[0].authorization, 'Bearer stub-key');
  assert.equal(requests[0].body.model, 'test-stub');
  assert.deepEqual(requests[0].body.messages, [{
    role: 'user',
    content: [
      { type: 'text', text: 'look' },
      ...IDS.flatMap((id) => [
        { type: 'text', text: `Screenshot for ${id}` },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${screen(id)}` } },
      ]),
    ],
  }]);
  assert.deepEqual(requests[1].body.messages, [{ role: 'user', content: 'text only' }]);
});

test('ask accepts one code fence around the answer', async (t) => {
  const { env } = await provider(t, (res) => res.end(completion('```json\n{"a":1}\n```')));
  assert.deepEqual(await createAsk({ env })('q'), { a: 1 });
});

test('invalid images are refused before any request', async (t) => {
  const { env, requests } = await provider(t);
  const ask = createAsk({ env });
  for (const images of [null, {}, [null], [{ id: 'label', base64: 'AAAA' }], [{ id: IDS[0] }]]) {
    await assert.rejects(ask('q', images), /screenshots are invalid/);
  }
  assert.equal(requests.length, 0);
});

test('provider failures never quote the reply', async (t) => {
  const cases = [
    [(res) => { res.writeHead(500); res.end('SECRET'); }, /HTTP 500/],
    [(res) => res.end('SECRET'), /invalid JSON/],
    [(res) => res.end(completion('SECRET')), /not strict JSON/],
    [(res) => res.end(completion('{}', { finish_reason: 'length' })), /truncated/],
    [(res) => res.end('{}'), /no message content/],
    [(res) => res.end(Buffer.alloc(2_000_001, 'x')), /too large/],
  ];
  for (const [respond, expected] of cases) {
    const { env } = await provider(t, respond);
    await assert.rejects(createAsk({ env })('q'), (error) => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes('SECRET'));
      return true;
    });
  }
});

test('redirects are not followed', async (t) => {
  const { env, requests } = await provider(t, (res) => { res.writeHead(307, { Location: '/elsewhere' }); res.end(); });
  await assert.rejects(createAsk({ env })('q'), /redirect/);
  assert.equal(requests.length, 1);
});

test('a silent provider times out', async (t) => {
  const { env } = await provider(t, (res) => t.after(() => res.destroy()));
  await assert.rejects(createAsk({ env, timeoutMs: 200 })('q'), /timed out/);
});

test('unsafe configuration is refused', () => {
  const base = (url) => ({ INVESTIGATOR_MODEL: 'm', INVESTIGATOR_BASE_URL: url });
  assert.throws(() => createAsk({ env: {} }), /INVESTIGATOR_MODEL/);
  assert.throws(() => createAsk({ env: base('http://example.org/v1') }), /https/);
  assert.throws(() => createAsk({ env: base('ftp://127.0.0.1') }), /http or https/);
  assert.throws(() => createAsk({ env: base('https://u:p@example.org') }), /credentials/);
  assert.throws(() => createAsk({ env: base('https://example.org/?key=x') }), /query/);
  assert.throws(() => createAsk({ env: { INVESTIGATOR_MODEL: 'm', INVESTIGATOR_API_KEY: 'a\nb' } }), /invalid characters/);
});

test('load attaches each screenshot to its own record', async (t) => {
  const { args } = await inputs(t, { traces: { ...signals, ffffffffff: signal('unused') } });
  const loaded = await load(...args);
  assert.deepEqual(loaded.bundle, bundle);
  assert.deepEqual(loaded.traces, Object.fromEntries(IDS.map((id) => [id, { ...signal(id), screen: screen(id) }])));
});

test('main runs the engine with the callback and prints its full result', async (t) => {
  const { env, requests } = await provider(t);
  const { args } = await inputs(t);
  const { lines, out, err } = sink();
  const investigate = async (given, traces, ask) => {
    const answer = await ask('q', [{ id: IDS[1], base64: traces[IDS[1]].screen }]);
    return { response: answer, steps: [{ items: given.items.length }] };
  };

  assert.equal(await main(args, { env, investigate, out, err }), 0);
  assert.deepEqual(JSON.parse(lines.out.join('')), { response: { ok: true }, steps: [{ items: 2 }] });
  assert.deepEqual(lines.err, []);
  assert.equal(requests.length, 1);
});

test('bad inputs fail without a request and without leaking content or paths', async (t) => {
  const { env, requests } = await provider(t);
  const investigate = async () => assert.fail('the engine must not run');
  for (const change of [
    { evidence: 'SECRET' },
    { evidence: { ...bundle, SECRET: 1 } },
    { traces: 'SECRET' },
    { traces: { [IDS[0]]: signal(IDS[0]) } },
    { traces: { ...signals, [IDS[0]]: { ...signal(IDS[0]), SECRET: [] } } },
    { traces: { ...signals, [IDS[0]]: { ...signal(IDS[0]), dom: 'SECRET' } } },
  ]) {
    const { dir, args } = await inputs(t, change);
    const { lines, out, err } = sink();
    assert.equal(await main(args, { env, investigate, out, err }), 1);
    assert.deepEqual(lines.out, []);
    assert.ok(!lines.err.join('').includes('SECRET') && !lines.err.join('').includes(dir));
  }
  assert.equal(requests.length, 0);
});

test('engine errors are not printed', async (t) => {
  const { args } = await inputs(t);
  const { lines, out, err } = sink();
  const investigate = async () => { throw new Error('SECRET'); };
  assert.equal(await main(args, { env: { INVESTIGATOR_MODEL: 'm' }, investigate, out, err }), 1);
  assert.ok(!lines.err.join('').includes('SECRET'));
});

test('the command rejects wrong arguments with exit code 2', async () => {
  for (const args of [[], ['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'b', '--screens']]) {
    await assert.rejects(run(process.execPath, ['trace/live.mjs', ...args]), { code: 2 });
  }
});

test('the real agent and local HTTP adapter only reveal requested evidence',async t=>{
  const {args} = await inputs(t);
  const responses = [
    {calls:[{id:IDS[0],tool:'actions',reason:'Check the locator'}]},
    {calls:[{id:IDS[1],tool:'screen',reason:'Compare layout'}]},
    {groups:[{ids:IDS,cause:'unknown',hypothesis:'Need more data',evidence:['e'],nextCheck:'Check the spec'}]},
  ];
  const {env,requests} = await provider(t,res=>res.end(completion(JSON.stringify(responses.shift()))));
  const result = sink();
  assert.equal(await main(args,{env,...result}),0);
  assert.equal(requests.length,3);
  const [a,b,c] = requests.map(r=>r.body.messages[0].content);
  assert.equal(typeof a,'string');
  assert(!a.includes('click '+IDS[0]));
  assert(b.includes('click '+IDS[0]));
  assert(!b.includes('click '+IDS[1]));
  assert(c[2].image_url.url.endsWith(screen(IDS[1])));
  assert.deepEqual(JSON.parse(result.lines.out[0]).steps.map(s=>s.tool),['actions','screen']);
});
