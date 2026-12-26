import assert from 'node:assert/strict';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createShop, ORIGIN } from '../lab/shop.mjs';
import { extract } from '../trace/extract.mjs';

const { yazl } = createRequire(import.meta.url)('playwright-core/lib/zipBundle');

let dir;
let count = 0;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'trace-extract-')); });
after(() => rm(dir, { recursive: true, force: true }));

async function zipOf(files) {
  const zip = new yazl.ZipFile();
  for (const [name, text] of Object.entries(files)) zip.addBuffer(Buffer.from(text), name);
  zip.end();
  const path = join(dir, `${++count}.zip`);
  await pipeline(zip.outputStream, createWriteStream(path));
  return path;
}

const jsonl = (events) => events.map((e) => JSON.stringify(e)).join('\n');
const snapshot = (html) => ({
  type: 'frame-snapshot',
  snapshot: { frameId: 'f1', isMainFrame: true, frameUrl: `${ORIGIN}/cart?token=abc`, html },
});

// Snapshot 1 postorder: BASE 0, HEAD 1, text 2, P 3, text 4, BUTTON 5, BODY 6, HTML 7.
// Snapshot 2 postorder (references not counted): INPUT 0, INPUT 1, DIV 2, BODY 3, HTML 4.
const SNAPSHOTS = [
  snapshot(['HTML', {},
    ['HEAD', {}, ['BASE', { href: `${ORIGIN}/cart` }]],
    ['BODY', {},
      ['P', { id: 'status', class: 'secret-label' }, 'Cart updated'],
      ['BUTTON', { id: 'apply', onclick: '' }, 'Apply']]]),
  snapshot(['HTML', {},
    [[1, 1]],
    ['BODY', {},
      [[1, 3]],
      ['INPUT', { id: 'password', type: 'password', __playwright_value_: 'orchid-42' }],
      ['DIV', { id: 'form', hidden: '' }, ['INPUT', { id: 'address', __playwright_value_: '12 Harbour Street' }]]]]),
  snapshot(['HTML', {}, [[2, 1]], [[1, 3]]]),
];

const TRACE = [
  { type: 'context-options', version: 8 },
  { type: 'before', callId: 'c1', class: 'Frame', method: 'fill', params: { selector: '#password', value: 'orchid-42' },
    stack: [{ file: 'C:\\work\\tests.mjs', line: 1 }] },
  { type: 'after', callId: 'c1' },
  { type: 'before', callId: 'c2', class: 'Frame', method: 'click', params: { selector: '#apply' } },
  { type: 'after', callId: 'c2', error: { message: 'Timeout 1500ms exceeded.\n    at C:\\work\\tests.mjs:1:1' } },
  { type: 'console', messageType: 'error', text: `GET ${ORIGIN}/api/cart?secret=1 failed at C:\\work\\app.js` },
  { type: 'console', messageType: 'log', text: 'not wanted' },
  ...SNAPSHOTS,
];

const request = (url, response) => ({
  type: 'resource-snapshot',
  snapshot: {
    request: { method: 'GET', url, headers: [{ name: 'authorization', value: 'Bearer abc' }] },
    response,
  },
});
const NETWORK = [
  request(`${ORIGIN}/api/cart?secret=1`, { status: 503 }),
  request('http://inventory.shop.test/stock/p2', { status: -1, _failureText: 'net::ERR_NAME_NOT_RESOLVED' }),
  request('https://example.com/outside', { status: 200 }),
];

const good = () => ({ 'trace.trace': jsonl(TRACE), 'trace.network': jsonl(NETWORK) });

test('rebuilds the final DOM from references and keeps only safe fields', async () => {
  const result = await extract(await zipOf({ ...good(), 'resources/src.txt': 'source text' }));
  assert.deepEqual(result.actions, [
    'Frame.fill #password -> ok',
    'Frame.click #apply -> error: Timeout 1500ms exceeded.',
  ]);
  assert.deepEqual(result.network, [
    'GET /api/cart -> 503',
    'GET inventory.shop.test/stock/p2 -> net::ERR_NAME_NOT_RESOLVED',
  ]);
  assert.deepEqual(result.console, ['error: GET /api/cart failed at <path>']);
  assert.deepEqual(result.dom.map((line) => line.trim()), [
    'page /cart',
    'paragraph #status "Cart updated"',
    'textbox #password [type=password] value=[redacted]',
    'div #form [hidden]',
    'textbox #address value="12 Harbour Street" (inside hidden)',
  ]);
  assert.doesNotMatch(JSON.stringify(result), /orchid|secret|token|Bearer|tests\.mjs|app\.js|source text/);
});

test('inline fixtures may have an empty network file but shop captures must have requests', async () => {
  const inline = jsonl(TRACE).replaceAll(ORIGIN + '/cart?token=abc', 'about:blank');
  const result = await extract(await zipOf({'trace.trace': inline, 'trace.network': ''}));
  assert.deepEqual(result.network, []);
  assert.equal(result.dom[0], 'page about:blank');
  await assert.rejects(extract(await zipOf({...good(), 'trace.network': ''})), /no lab network/);
});

test('rejects missing, malformed and oversized input', async () => {
  const bad = async (files, message) => assert.rejects(extract(await zipOf(files)), message);
  await bad({ 'trace.trace': jsonl(TRACE) }, /missing trace\.network/);
  await bad({ ...good(), 'trace.trace': '{oops' }, /bad JSON/);
  await bad({ ...good(), 'trace.trace': jsonl(TRACE.slice(0, 3)) }, /no DOM snapshot/);
  await bad({ ...good(), 'trace.trace': jsonl([...TRACE.slice(0, 3), snapshot(['HTML', {}, [[5, 0]]])]) }, /broken DOM reference/);
  await bad({ ...good(), 'trace.trace': jsonl([...TRACE.slice(0, 3), snapshot(['HTML', {}, [[0, 9]]])]) }, /broken DOM reference/);
  await bad({ ...good(), 'trace.network': ' '.repeat(16 * 1024 * 1024 + 1) }, /too large/);
  await assert.rejects(extract(join(dir, 'absent.zip')), { message: 'Invalid trace: cannot open the zip archive' });
});

test('reads a real Chromium trace of the lab shop', async () => {
  const path = join(dir, 'real.zip');
  const handle = createShop();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.tracing.start({ snapshots: true, screenshots: true, sources: false });
    await context.route('**/*', (route) => {
      const req = route.request();
      const body = req.postData() ? JSON.parse(req.postData()) : undefined;
      return route.fulfill(handle(req.method(), new URL(req.url()), body));
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/login`);
    await page.fill('#email', 'dana@shop.test');
    await page.fill('#password', 'not-the-password');
    await page.click('#submit');
    await page.locator('#login-error', { hasText: 'incorrect' }).waitFor();
    await context.tracing.stop({ path });
  } finally {
    await browser.close();
  }

  const result = await extract(path);
  const dom = result.dom.join('\n');
  assert.ok(result.actions.some((line) => line.includes('#submit -> ok')));
  assert.ok(result.network.includes('POST /api/login -> 401'));
  assert.ok(result.console.some((line) => line.includes('returned 401')));
  assert.match(dom, /button #logout "Log out"/);
  assert.match(dom, /#login-error "Email or password is incorrect"/);
  assert.match(dom, /#password \[type=password\] value=\[redacted\]/);
  assert.doesNotMatch(JSON.stringify(result), /not-the-password|dana@/);
});
