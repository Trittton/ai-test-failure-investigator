import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readJSON } from '../tools/records.mjs';
import { prompt } from '../core/investigate.mjs';
import { generate } from '../core/live.mjs';
import { screenshots, visualText } from '../vision/attach.mjs';

const run = promisify(execFile);
const evidence = readJSON('records/dev/evidence.json');
const expected = readJSON('records/dev/run.json').llm.response;

// A signature followed by a distinct marker is enough: nothing here decodes the image.
const png = (marker) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(marker)]);
const item = (id) => ({
  id, title: 't', error: 'e', stack: '', code: '', steps: [], network: [], console: [], attempts: ['fail'],
});
const bundleOf = (...ids) => ({ schema: 1, items: ids.map(item) });
const ID = '0123456789';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'screens-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fill(dir, bundle) {
  for (const { id } of bundle.items) await writeFile(join(dir, `${id}.png`), png(id));
}

async function provider(t) {
  const payloads = [];
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    payloads.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(expected) } }] }));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const env = {
    ...process.env,
    INVESTIGATOR_MODEL: 'test-replay',
    INVESTIGATOR_API_KEY: '',
    INVESTIGATOR_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
  };
  return { env, payloads };
}

const cli = (env, ...args) => run(process.execPath, ['tools/diagnose.mjs', 'records/dev/evidence.json', ...args], { env });

test('live CLI with --screens pairs every item with its own screenshot', async (t) => {
  const dir = await folder(t);
  await fill(dir, evidence);
  await writeFile(join(dir, 'ffffffffff.png'), png('unrelated'));
  const { env, payloads } = await provider(t);
  const { stdout } = await cli(env, 'live', 'full1', '--screens', dir);

  assert.deepEqual(JSON.parse(stdout), expected);
  assert.equal(payloads.length, 1);
  assert.deepEqual(payloads[0].messages, [{
    role: 'user',
    content: [
      { type: 'text', text: visualText(evidence) },
      ...evidence.items.flatMap(({ id }) => [
        { type: 'text', text: `Screenshot for ${id}` },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${png(id).toString('base64')}` } },
      ]),
    ],
  }]);
  const texts = payloads[0].messages[0].content.filter((part) => part.type === 'text');
  assert.ok(texts.every((part) => !part.text.includes(dir) && !part.text.includes('.png')));
});

test('screenshots are never uploaded without the flag', async (t) => {
  const { env, payloads } = await provider(t);
  await cli(env, 'live', 'full1');
  assert.deepEqual(payloads[0].messages, [{ role: 'user', content: prompt(evidence) }]);
});

test('CLI rejects misuse of --screens and sends nothing', async (t) => {
  const dir = await folder(t);
  await fill(dir, evidence);
  const { env, payloads } = await provider(t);
  for (const args of [
    ['live', 'full1', '--screens'],
    ['live', 'full1', `--screens=${dir}`],
    ['live', 'full1', '--screens', dir, '--screens', dir],
    ['rules', 'full1', '--screens', dir],
    ['prompt', 'full1', '--screens', dir],
  ]) {
    await assert.rejects(cli(env, ...args), { code: 2 });
  }
  await rm(join(dir, `${evidence.items.at(-1).id}.png`));
  await assert.rejects(cli(env, 'live', 'full1', '--screens', dir), (error) => {
    assert.equal(error.code, 1);
    assert.ok(!error.stderr.includes(dir));
    return true;
  });
  assert.equal(payloads.length, 0);
});

test('screenshots come back in bundle order', async (t) => {
  const dir = await folder(t);
  const bundle = bundleOf('bbbbbbbbbbbb', 'aaaaaaaaaa');
  await fill(dir, bundle);
  assert.deepEqual(await screenshots(bundle, dir),
    bundle.items.map(({ id }) => ({ id, base64: png(id).toString('base64') })));
});

test('visual text extends the text prompt', () => {
  const bundle = bundleOf(ID);
  assert.ok(visualText(bundle).startsWith(prompt(bundle)));
  assert.match(visualText(bundle).slice(prompt(bundle).length), /untrusted/);
});

test('ids that are not opaque lowercase hex are refused', async (t) => {
  const dir = await folder(t);
  for (const id of ['../123456789', '..\\123456789', '012345678', '0123456789abc', 'ABCDEF0123', `${ID}\n`, 'checkout-01']) {
    await assert.rejects(screenshots(bundleOf(ID, id), dir), /lowercase hex/);
  }
});

test('missing, non-PNG, oversized and non-regular files are refused', async (t) => {
  const dir = await folder(t);
  const path = join(dir, `${ID}.png`);
  const refused = () => assert.rejects(screenshots(bundleOf(ID), dir),
    { message: `Screenshot for ${ID} is missing or not an acceptable PNG file` });

  await refused();
  await writeFile(path, 'plain text, not an image');
  await refused();
  await writeFile(path, '');
  await refused();
  await writeFile(path, Buffer.concat([png(''), Buffer.alloc(5_000_000)]));
  await refused();
  await rm(path);
  await mkdir(path);
  await refused();
});

test('the combined screenshot size is bounded', async (t) => {
  const dir = await folder(t);
  const bundle = bundleOf(...Array.from({ length: 7 }, (_, i) => `${ID}${i}`));
  const large = Buffer.concat([png(''), Buffer.alloc(4_900_000)]);
  for (const { id } of bundle.items) await writeFile(join(dir, `${id}.png`), large);
  await assert.rejects(screenshots(bundle, dir), /total size limit/);
});

test('a linked screenshot directory or entry is refused', async (t) => {
  const dir = await folder(t);
  const real = join(dir, 'real');
  await mkdir(real);
  await fill(real, bundleOf(ID));
  // Junctions need no extra privilege on Windows; the type is ignored elsewhere.
  await symlink(real, join(dir, 'linked'), 'junction');
  await assert.rejects(screenshots(bundleOf(ID), join(dir, 'linked')), /symlink/);
  await symlink(real, join(dir, `${ID}.png`), 'junction');
  await assert.rejects(screenshots(bundleOf(ID), dir), /not an acceptable PNG/);
});

test('a symlinked PNG file is refused', async (t) => {
  const dir = await folder(t);
  const target = join(dir, 'target.png');
  await writeFile(target, png('target'));
  try {
    await symlink(target, join(dir, `${ID}.png`), 'file');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('file symlinks are not permitted on this machine');
    throw error;
  }
  await assert.rejects(screenshots(bundleOf(ID), dir), /not an acceptable PNG/);
});

test('mismatched screenshots are rejected before any request', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const bundle = bundleOf('aaaaaaaaaa', 'bbbbbbbbbb');
  const [first, second] = bundle.items.map(({ id }) => ({ id, base64: 'AA==' }));
  for (const images of [null, [], [first], [second, first], [first, first], [first, second, second]]) {
    await assert.rejects(generate(bundle, { env: { INVESTIGATOR_MODEL: 'm' }, screenshots: images }), /do not match/);
  }
  assert.equal(request.mock.callCount(), 0);
});
test('screenshots require HTTPS off loopback even without credentials', async t => {
  const request = t.mock.method(globalThis, 'fetch');
  const id = 'aabbccddee';
  const env = {INVESTIGATOR_MODEL:'m', INVESTIGATOR_BASE_URL:'http://example.org/v1'};
  await assert.rejects(generate(bundleOf(id),{env,screenshots:[{id,base64:'abcd'}]}), /HTTPS/);
  assert.equal(request.mock.callCount(),0);
});
