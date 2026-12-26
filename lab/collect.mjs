#!/usr/bin/env node
// Usage: node lab/collect.mjs <dev|eval> <output-directory> [--screens [--trace]]
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { createShop, ORIGIN, INVENTORY } from './shop.mjs';
import { TESTS } from './tests.mjs';
import { DEV, EVAL } from './faults.mjs';

const ATTEMPTS = 3;
const TIMEOUT = 1500;
const VIEWPORT = { width: 900, height: 560 }; // used only with --screens
const SHOT_TIMEOUT = 5000;
const SHOP_HOSTS = new Set([new URL(ORIGIN).host, new URL(INVENTORY).host]);

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clean = (s) => s
  .replace(/\u001b\[[0-9;]*m/g, '')
  .replace(/file:\/\/\S+|[A-Za-z]:\\\S+/g, '<path>')
  .replaceAll(ORIGIN, '')
  .trim();
const lit = (v) => (v instanceof RegExp ? String(v) : typeof v === 'string' ? `'${v}'` : String(v));
const frames = (stack) => stack.split('\n')
  .map((l) => l.match(/at (?:async )?(?:(?:Object\.)?([\w$]+) )?\(?.*tests\.mjs:(\d+):(\d+)/))
  .filter(Boolean)
  .slice(0, 2)
  .map(([, fn, line, col]) => `at ${fn ?? 'test'} (tests.mjs:${line}:${col})`)
  .join('\n');

function driver(page, log) {
  const note = (code, step) => { log.code.push(code); log.steps.push(step); };
  const act = async (code, step, fn) => {
    const stack = new Error().stack;
    note(code, step);
    try {
      await fn();
    } catch (e) {
      // Keep the error headline and the locator Playwright was waiting for.
      const [head, ...rest] = e.message.split('\n');
      const waiting = rest.find((l) => l.includes('waiting for'));
      throw Object.assign(new Error([head, waiting?.replace(/^\s*-\s*/, '')].filter(Boolean).join('; ')), { trace: stack });
    }
  };
  const check = async (code, step, selector, expected, read) => {
    const stack = new Error().stack;
    note(code, step);
    const end = Date.now() + TIMEOUT;
    let actual;
    for (;;) {
      try {
        actual = await read(page.locator(selector));
      } catch (e) {
        actual = `<unreadable: ${e.message.split('\n')[0]}>`;
      }
      if (expected instanceof RegExp ? expected.test(actual) : actual === expected) return;
      if (Date.now() >= end) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Object.assign(new Error(`${selector}: expected ${lit(expected)}, received ${lit(actual)} after ${TIMEOUT}ms`), { trace: stack });
  };
  const missing = '<element not found>';
  return {
    goto: (path) => act(`await page.goto('${path}')`, `open ${path}`, () => page.goto(ORIGIN + path)),
    reload: () => act('await page.reload()', 'reload', () => page.reload()),
    click: (s) => act(`await page.click('${s}')`, `click ${s}`, () => page.click(s)),
    fill: (s, v) => act(`await page.fill('${s}', '${s === '#password' ? '[redacted]' : v}')`, `fill ${s}`, () => page.fill(s, v)),
    text: (s, v) => check(`await expect(page.locator('${s}')).toHaveText(${lit(v)})`, `check text of ${s}`, s, v,
      async (l) => ((await l.count()) ? (await l.first().textContent({ timeout: 200 })).trim() : missing)),
    value: (s, v) => check(`await expect(page.locator('${s}')).toHaveValue('${v}')`, `check value of ${s}`, s, v,
      async (l) => ((await l.count()) ? l.first().inputValue({ timeout: 200 }) : missing)),
    count: (s, v) => check(`await expect(page.locator('${s}')).toHaveCount(${v})`, `count ${s}`, s, v, (l) => l.count()),
    visible: (s) => check(`await expect(page.locator('${s}')).toBeVisible()`, `check ${s} is visible`, s, true, (l) => l.isVisible()),
  };
}

// tracing.stop() only writes to a path; go through a temporary file so the zip is held like the PNG.
async function stopTrace(context) {
  const dir = await mkdtemp(join(tmpdir(), 'trace-'));
  try {
    const path = join(dir, 'trace.zip');
    await context.tracing.stop({ path });
    return await readFile(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function attempt(browser, name, fault, n, screens, trace) {
  const active = fault && (!fault.on || fault.on.includes(n));
  const handle = createShop(fault?.shop, n);
  const log = { code: [], steps: [], network: [], console: [] };
  const context = await browser.newContext({ serviceWorkers: 'block', ...(screens && { viewport: VIEWPORT }) });
  try {
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!SHOP_HOSTS.has(url.host)) return route.abort('blockedbyclient');
      const method = request.method();
      const label = `${method} ${url.origin === ORIGIN ? '' : url.host}${url.pathname}${url.search}`;
      const rule = active ? fault.net : undefined;
      const hit = rule && url.host === (rule.host ?? new URL(ORIGIN).host)
        && (!rule.path || url.pathname === rule.path)
        && (!rule.method || method === rule.method)
        && (!rule.query || url.searchParams.has(rule.query));
      if (hit && rule.abort) {
        const code = { connectionreset: 'CONNECTION_RESET', namenotresolved: 'NAME_NOT_RESOLVED', timedout: 'TIMED_OUT' }[rule.abort];
        log.network.push(`${label} -> net::ERR_${code}`);
        return route.abort(rule.abort);
      }
      const response = hit
        ? { status: rule.status, contentType: rule.body.startsWith('{') ? 'application/json' : 'text/plain', body: rule.body }
        : handle(method, url, request.postData() ? JSON.parse(request.postData()) : undefined);
      if (url.pathname.startsWith('/api/') || url.origin === INVENTORY || response.status >= 400) {
        log.network.push(`${label} -> ${response.status} ${clip(response.body, 90)}`);
      }
      return route.fulfill({ ...response, headers: { 'access-control-allow-origin': '*' } });
    });
    if (trace) await context.tracing.start({ snapshots: true, screenshots: true, sources: false });
    const page = await context.newPage();
    page.setDefaultTimeout(TIMEOUT);
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && log.console.push(clip(clean(m.text()), 110)));
    page.on('pageerror', (e) => log.console.push(clip(clean(`Uncaught ${e.message}`), 110)));
    try {
      await TESTS[name].run(driver(page, log), fault?.variant ?? {});
      return { passed: true };
    } catch (e) {
      // Freeze the text evidence before the screenshot, so late events cannot change it.
      const evidence = {
        title: TESTS[name].title,
        error: clip(clean(e.message), 220),
        stack: frames(e.trace ?? e.stack ?? ''),
        code: log.code.slice(-3).join('\n'),
        steps: log.steps.slice(-5),
        network: log.network.slice(-3),
        console: [...new Set(log.console)].slice(-2),
      };
      // The image stays in memory, outside the evidence, until validation passes.
      const image = screens
        ? await page.screenshot({ type: 'png', animations: 'disabled', timeout: SHOT_TIMEOUT })
        : undefined;
      const zip = trace ? await stopTrace(context) : undefined;
      return { passed: false, evidence, image, zip };
    }
  } finally {
    await context.close();
  }
}

async function runSuite(browser, fault, screens, trace) {
  const results = {};
  // Isolate every attempt in its own browser context. Collect in declaration
  // order even when the independent checks complete out of order.
  const queue = [];
  for (const name of Object.keys(TESTS)) {
    results[name] = [];
    for (let n = 1; n <= ATTEMPTS; n++) queue.push({ name, n });
  }
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (queue.length) {
      const { name, n } = queue.shift();
      // Trace only the attempt expected to fail first. A different outcome fails the whole run.
      const traced = trace && fault?.expect[name]?.indexOf('F') === n - 1;
      results[name][n - 1] = await attempt(browser, name, fault, n, screens, traced);
    }
  }));
  return results;
}

const pattern = (runs) => runs.map((r) => (r.passed ? 'P' : 'F')).join('');
const tally = (results) => {
  const all = Object.values(results).flat();
  const passed = all.filter((r) => r.passed).length;
  return { attempts: all.length, passed, failed: all.length - passed };
};

async function main() {
  const [split, outArg, ...flags] = process.argv.slice(2);
  const screens = flags.includes('--screens');
  const trace = flags.includes('--trace');
  if (!['dev', 'eval'].includes(split) || !outArg || flags.length !== Number(screens) + Number(trace) || (trace && !screens)) {
    console.error('Usage: node lab/collect.mjs <dev|eval> <output-directory> [--screens [--trace]]');
    process.exitCode = 2;
    return;
  }
  const faults = split === 'dev' ? DEV : EVAL;
  const out = resolve(outArg);
  await mkdir(out, { recursive: true });

  const checks = { schema: 1, split, ok: false, controls: null, faults: [], unexpected: [] };
  const items = [];
  const cases = [];
  const images = new Map(); // item id -> PNG buffer
  const traces = new Map(); // item id -> trace zip buffer
  const browser = await chromium.launch();
  try {
    const controls = await runSuite(browser, undefined, screens);
    checks.controls = { tests: Object.keys(TESTS).length, ...tally(controls) };
    for (const [name, runs] of Object.entries(controls)) {
      if (pattern(runs) !== 'PPP') {
        checks.unexpected.push({ case: 'control', test: name, expected: 'PPP', actual: pattern(runs), error: runs.find((r) => !r.passed).evidence.error });
      }
    }
    // Faults run only against a clean baseline.
    for (const [index, fault] of checks.unexpected.length ? [] : faults.entries()) {
      const caseId = `${split}-${index + 1}`;
      const results = await runSuite(browser, fault, screens, trace);
      const ids = [];
      for (const [name, runs] of Object.entries(results)) {
        const actual = pattern(runs);
        const expected = fault.expect[name] ?? 'PPP';
        const failed = runs.find((r) => !r.passed);
        if (actual !== expected) checks.unexpected.push({ case: caseId, test: name, expected, actual, error: failed?.evidence.error });
        if (!failed) continue;
        const id = createHash('sha256').update(`${split}/${index}/${name}`).digest('hex').slice(0, 10);
        ids.push(id);
        // Same attempt as the text evidence below.
        if (failed.image) images.set(id, failed.image);
        if (failed.zip) traces.set(id, failed.zip);
        items.push({ id, ...failed.evidence, attempts: runs.map((r) => (r.passed ? 'pass' : 'fail')) });
      }
      cases.push({ id: caseId, cause: fault.cause, summary: fault.summary, ids: ids.sort() });
      checks.faults.push({ case: caseId, affectedTests: ids.length, ...tally(results) });
      console.log(`${caseId}: ${ids.length} affected test(s)`);
    }
  } finally {
    await browser.close();
  }

  checks.ok = checks.unexpected.length === 0;
  const save = (file, data) => writeFile(join(out, file), `${JSON.stringify(data, null, 1)}\n`);
  await save('checks.json', checks);
  if (!checks.ok) {
    console.error('Unexpected results; evidence.json and key.json were not written:');
    console.error(JSON.stringify(checks.unexpected, null, 1));
    process.exitCode = 1;
    return;
  }
  if (screens) {
    await mkdir(join(out, 'images'), { recursive: true });
    for (const [id, image] of images) await writeFile(join(out, 'images', `${id}.png`), image);
  }
  if (trace) {
    await mkdir(join(out, 'traces'), { recursive: true });
    for (const [id, zip] of traces) await writeFile(join(out, 'traces', `${id}.zip`), zip);
  }
  // Ordering by hash shuffles items so that neighbours do not reveal a shared cause.
  items.sort((a, b) => a.id.localeCompare(b.id));
  await save('evidence.json', { schema: 1, items });
  await save('key.json', { cases });
  console.log(`${split}: ${cases.length} cases, ${items.length} items, ${JSON.stringify(items).length} evidence characters`);
}

await main();
