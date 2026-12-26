#!/usr/bin/env node
// Usage: node vision/lab.mjs <output-directory> [--trace]
// Eight controlled browser failures in four matched pairs. The two cases of a pair
// share every textual observation; only the screenshot shows which side is at fault.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { expect as baseExpect } from 'playwright/test';
import { validateBundle } from '../core/investigate.mjs';
import { SCREENS } from './screen-shop.mjs';

const ATTEMPTS = 3;
const TIMEOUT = 1500;
const VIEWPORT = { width: 900, height: 560 };
const expect = baseExpect.configure({ timeout: TIMEOUT });

// `run` is the failing test. `corrected` is the repaired test for the pair's test-defect case.
const PAIRS = [
  {
    pair: 'place-order-reach',
    screen: 'placeOrder',
    title: 'checkout: the order can be placed from the opening view',
    steps: ['open checkout', 'check that the Place order button is in the viewport'],
    code: "await expect(page.getByRole('button', { name: 'Place order' })).toBeInViewport();",
    run: async (page) => {
      await expect(page.getByRole('button', { name: 'Place order' })).toBeInViewport();
    },
    corrected: async (page) => {
      const button = page.getByRole('button', { name: 'Place order' });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
    },
    product: 'A fixed-height summary card clips the Place order button, so shoppers cannot reach it.',
    test: 'The test assumes the button is above the fold; this viewport correctly uses a scrolling single-column layout.',
  },
  {
    pair: 'address-dialog',
    screen: 'addressDialog',
    title: 'checkout: shopper continues from details to payment',
    steps: ['open checkout with a completed address', 'click Continue to payment', 'check that the Payment heading is visible'],
    code: "await page.getByRole('button', { name: 'Continue to payment' }).click();\nawait expect(page.getByRole('heading', { name: 'Payment', exact: true })).toBeVisible();",
    run: async (page) => {
      await page.getByRole('button', { name: 'Continue to payment' }).click({ timeout: TIMEOUT });
      await expect(page.getByRole('heading', { name: 'Payment', exact: true })).toBeVisible();
    },
    corrected: async (page) => {
      await page.getByRole('button', { name: 'Use suggested address' }).click({ timeout: TIMEOUT });
      await page.getByRole('button', { name: 'Continue to payment' }).click({ timeout: TIMEOUT });
      await expect(page.getByRole('heading', { name: 'Payment', exact: true })).toBeVisible();
    },
    product: 'An address confirmation dialog blocks checkout although the suggested address is identical to the entered one.',
    test: 'The test skips a legitimate confirmation step: the suggested unit and postcode differ from the entered address.',
  },
  {
    pair: 'invoice-total',
    screen: 'invoice',
    title: 'confirmation: invoice shows the amount charged',
    steps: ['open the order confirmation', 'check the invoice total'],
    code: "await expect(page.getByTestId('invoice-total')).toHaveText('$128.00');",
    run: async (page) => {
      await expect(page.getByTestId('invoice-total')).toHaveText('$128.00');
    },
    corrected: async (page) => {
      await expect(page.getByTestId('invoice-total')).toHaveText('$140.00');
    },
    product: 'The invoice total is 12 dollars more than its lines: subtotal 128 with free shipping is shown as 140.',
    test: 'The expected total is invalid: the order includes 12 dollars of express shipping, so 140 is correct.',
  },
  {
    pair: 'review-items',
    screen: 'reviewItems',
    title: 'review: every ordered product is listed before payment',
    steps: ['open order review', 'count the listed order items'],
    code: "await expect(page.getByRole('list', { name: 'Order items' }).getByRole('listitem')).toHaveCount(3);",
    run: async (page) => {
      await expect(page.getByRole('list', { name: 'Order items' }).getByRole('listitem')).toHaveCount(3);
    },
    corrected: async (page) => {
      const listed = page.getByRole('list', { name: 'Order items' }).getByRole('listitem');
      await expect(listed).toHaveCount(2);
      await page.getByRole('tab', { name: 'Pre-order (1)' }).click({ timeout: TIMEOUT });
      await expect(listed).toHaveCount(1);
    },
    product: 'One ordered product is missing from the list of all items although the count and subtotal include it.',
    test: 'The test counts only the open tab; the third product is correctly listed under Pre-order.',
  },
];

const shortHash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 10);

// Keep the assertion itself; the call log holds timing and element markup that vary.
const errorText = (error) => error.message
  .replace(/\u001b\[[0-9;]*m/g, '')
  .split(/\n\s*Call log:/)[0]
  .replace(/\n{2,}/g, '\n')
  .trim();

const frame = (error) => {
  const at = (error.stack ?? '').match(/lab\.mjs:(\d+):(\d+)/);
  return at ? `at test (lab.mjs:${at[1]}:${at[2]})` : '';
};

// tracing.stop() only writes to a path; go through a temporary file so the zip is held like the PNG.
async function stopTrace(context) {
  const { tmpdir } = await import('node:os'); // local import: the line numbers above are evidence
  const dir = await mkdtemp(join(tmpdir(), 'trace-'));
  try {
    const path = join(dir, 'trace.zip');
    await context.tracing.stop({ path });
    return await readFile(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function attempt(browser, html, test, { capture = false, trace = false } = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const network = [];
  const logs = [];
  try {
    await context.route('**/*', (route) => {
      network.push(`${route.request().method()} ${route.request().url()} -> blocked`);
      return route.abort('blockedbyclient');
    });
    if (trace) await context.tracing.start({ snapshots: true, screenshots: true, sources: false });
    const page = await context.newPage();
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && logs.push(m.text()));
    page.on('pageerror', (e) => logs.push(`Uncaught ${e.message}`));
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    try {
      await test(page);
      return { passed: true, network, console: logs };
    } catch (error) {
      // The first failing frame, taken while the context is still alive.
      const image = capture ? await page.screenshot({ animations: 'disabled', caret: 'hide' }) : null;
      // A passing attempt never stops its trace, so closing the context discards it.
      const zip = trace ? await stopTrace(context) : null;
      return { passed: false, error: errorText(error), stack: frame(error), network, console: logs, image, zip };
    }
  } finally {
    await context.close();
  }
}

async function main() {
  const outArg = process.argv[2];
  const trace = process.argv.slice(3).includes('--trace');
  if (!outArg || outArg === '--trace') {
    console.error('Usage: node vision/lab.mjs <output-directory> [--trace]');
    process.exitCode = 2;
    return;
  }
  const out = resolve(outArg);
  await mkdir(join(out, 'images'), { recursive: true });

  const counts = { cases: 0, pairs: PAIRS.length, failingAttempts: 0, controlAttempts: 0, controlPasses: 0, images: 0, externalRequests: 0 };
  const assertions = [];
  const record = (name, ok, detail) => assertions.push({ name, ok: Boolean(ok), ...(ok || !detail ? {} : { detail }) });
  const items = [];
  const cases = [];
  const images = new Map();
  const traces = new Map();

  const browser = await chromium.launch();
  try {
    for (const scenario of PAIRS) {
      const matched = [];
      for (const cause of ['product', 'test']) {
        const name = `${scenario.pair}/${cause}`;
        const id = shortHash(`vision/${name}`);
        const runs = [];
        for (let n = 0; n < ATTEMPTS; n++) {
          runs.push(await attempt(browser, SCREENS[scenario.screen](cause), scenario.run, { capture: n === 0, trace: trace && n === 0 }));
        }
        // Product case: same test on the repaired page. Test case: repaired test on the same page.
        const controls = [];
        for (let n = 0; n < ATTEMPTS; n++) {
          controls.push(cause === 'product'
            ? await attempt(browser, SCREENS[scenario.screen]('fixed'), scenario.run)
            : await attempt(browser, SCREENS[scenario.screen]('test'), scenario.corrected));
        }
        counts.cases++;
        counts.failingAttempts += runs.filter((r) => !r.passed).length;
        counts.controlAttempts += controls.length;
        counts.controlPasses += controls.filter((r) => r.passed).length;
        counts.externalRequests += [...runs, ...controls].reduce((sum, r) => sum + r.network.length, 0);

        const [first] = runs;
        const allFailed = runs.every((r) => !r.passed);
        record(`${name}: fails ${ATTEMPTS}/${ATTEMPTS}`, allFailed);
        record(`${name}: identical failure on every attempt`,
          allFailed && runs.every((r) => r.error === first.error && r.stack === first.stack), runs.map((r) => r.error));
        record(`${name}: control passes ${ATTEMPTS}/${ATTEMPTS}`,
          controls.every((r) => r.passed), controls.find((r) => !r.passed)?.error);
        if (!allFailed) continue;

        const png = first.image;
        // Width and height sit at fixed offsets in the PNG header.
        record(`${name}: screenshot is ${VIEWPORT.width}x${VIEWPORT.height}`,
          png.readUInt32BE(16) === VIEWPORT.width && png.readUInt32BE(20) === VIEWPORT.height);
        images.set(id, png);
        if (first.zip) traces.set(id, first.zip);

        const item = {
          id,
          title: scenario.title,
          error: first.error,
          stack: first.stack,
          code: scenario.code,
          steps: scenario.steps,
          network: first.network,
          console: first.console,
          attempts: runs.map((r) => (r.passed ? 'pass' : 'fail')),
        };
        items.push(item);
        matched.push({ item, png });
        cases.push({ id: `vision-${cases.length + 1}`, ids: [id], summary: scenario[cause], cause, pair: scenario.pair });
      }
      const text = ({ item }) => JSON.stringify({ ...item, id: '' });
      record(`${scenario.pair}: textual evidence is identical`, matched.length === 2 && text(matched[0]) === text(matched[1]),
        matched.map((m) => m.item.error));
      record(`${scenario.pair}: screenshots differ`, matched.length === 2 && !matched[0].png.equals(matched[1].png));
    }
  } finally {
    await browser.close();
  }

  record('no external requests', counts.externalRequests === 0);
  // Ordering by opaque id keeps matched cases from being listed as neighbours by construction.
  items.sort((a, b) => a.id.localeCompare(b.id));
  const bundle = { schema: 1, items };
  try {
    validateBundle(bundle);
    record('evidence bundle is valid', true);
  } catch (error) {
    record('evidence bundle is valid', false, error.message);
  }

  for (const [id, png] of images) await writeFile(join(out, 'images', `${id}.png`), png);
  counts.images = images.size;
  if (trace) {
    await mkdir(join(out, 'traces'), { recursive: true });
    for (const [id, zip] of traces) await writeFile(join(out, 'traces', `${id}.zip`), zip);
  }
  const ok = assertions.every((a) => a.ok);
  const save = (file, data) => writeFile(join(out, file), `${JSON.stringify(data, null, 1)}\n`);
  await save('checks.json', { schema: 1, ok, counts, assertions });
  if (!ok) {
    console.error('Checks failed; evidence.json and key.json were not written:');
    console.error(JSON.stringify(assertions.filter((a) => !a.ok), null, 1));
    process.exitCode = 1;
    return;
  }
  await save('evidence.json', bundle);
  await save('key.json', { cases });
  console.log(`vision: ${counts.cases} cases, ${counts.failingAttempts} failing attempts, ${counts.controlPasses}/${counts.controlAttempts} control passes, ${counts.images} images`);
}

await main();
