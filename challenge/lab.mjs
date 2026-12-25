#!/usr/bin/env node
// Usage: node challenge/lab.mjs <output-directory>
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp, FILES, METRICS, ORIGIN } from './app.mjs';
import { BATCHES, FAULTS } from './faults.mjs';
import { TESTS } from './tests.mjs';

const ATTEMPTS = 3;
const TIMEOUT = 2000;
const WORKERS = 6;
const MAX_AVERAGE_CHARS = 900;
const HOSTS = new Set([ORIGIN, FILES, METRICS].map((o) => new URL(o).host));

const hash = (s) => createHash('sha256').update(s).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clean = (s) => s
  .replace(/\u001b\[[0-9;]*m/g, '')
  .replaceAll(ORIGIN, '')
  .replace(/file:\/\/\S+|[A-Za-z]:\\\S+/g, '<path>')
  .trim();
const label = (url) => {
  const u = new URL(url);
  return u.origin === ORIGIN ? u.pathname : `${u.host}${u.pathname}`;
};

// A small limiter so that every suite can share one pool of browser contexts.
let running = 0;
const waiting = [];
async function limited(fn) {
  if (running >= WORKERS) await new Promise((r) => waiting.push(r));
  else running++;
  try {
    return await fn();
  } finally {
    if (waiting.length) waiting.shift()();
    else running--;
  }
}

function driver(page, log) {
  const lit = (v) => (typeof v === 'string' ? `'${v}'` : String(v));
  const note = (code, step) => { log.code.push(code); log.steps.push(step); };
  const act = async (code, step, fn) => {
    const trace = new Error().stack;
    note(code, step);
    try {
      await fn();
    } catch (e) {
      // Keep the headline and, if present, what Playwright was waiting for.
      const [head, ...rest] = e.message.split('\n');
      const wait = rest.find((l) => l.includes('waiting for'))?.replace(/^\s*-\s*/, '');
      throw Object.assign(new Error([head, wait].filter(Boolean).join('; ')), { trace });
    }
  };
  const check = async (code, step, selector, expected, read) => {
    const trace = new Error().stack;
    note(code, step);
    const end = Date.now() + TIMEOUT;
    let actual;
    for (;;) {
      try {
        actual = await read(page.locator(selector));
      } catch (e) {
        actual = `<unreadable: ${e.message.split('\n')[0]}>`;
      }
      if (actual === expected) return;
      if (Date.now() >= end) break;
      await sleep(40);
    }
    throw Object.assign(new Error(`${selector}: expected ${lit(expected)}, received ${lit(actual)} after ${TIMEOUT}ms`), { trace });
  };
  const missing = '<element not found>';
  return {
    goto: (path) => act(`await page.goto('${path}')`, `open ${path}`, () => page.goto(ORIGIN + path, { timeout: 10000 })),
    reload: () => act('await page.reload()', 'reload', () => page.reload({ timeout: 10000 })),
    click: (s) => act(`await page.locator('${s}').click()`, `click ${s}`, () => page.locator(s).click()),
    fill: (s, v) => act(`await page.locator('${s}').fill('${v}')`, `fill ${s}`, () => page.locator(s).fill(v)),
    text: (s, v) => check(`await expect(page.locator('${s}')).toHaveText(${lit(v)})`, `check text of ${s}`, s, v,
      async (l) => ((await l.count()) ? (await l.first().textContent({ timeout: 200 })).trim() : missing)),
    value: (s, v) => check(`await expect(page.locator('${s}')).toHaveValue('${v}')`, `check value of ${s}`, s, v,
      async (l) => ((await l.count()) ? l.first().inputValue({ timeout: 200 }) : missing)),
    count: (s, v) => check(`await expect(page.locator('${s}')).toHaveCount(${v})`, `count ${s}`, s, v, (l) => l.count()),
  };
}

const frame = (stack) => {
  const match = stack.match(/tests\.mjs:(\d+):(\d+)/);
  return match ? `at test (tests.mjs:${match[1]}:${match[2]})` : '';
};

async function attempt(browser, name, faults, n, seed) {
  const active = faults.filter((f) => !f.on || f.on.includes(n));
  const flags = new Set(active.flatMap((f) => f.flags ?? []));
  const variant = Object.assign({}, ...active.map((f) => f.variant));
  const rules = active.flatMap((f) => (f.net ? [f.net] : []));
  // Background noise depends only on the run, test and attempt, never on the faults.
  const noise = parseInt(hash(`${seed}/${name}/${n}`).slice(0, 6), 16);
  const handle = createApp(flags, noise % 4 === 0);
  const log = { code: [], steps: [], network: [], console: [] };
  const pending = [];
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.route('**/*', async (route) => {
      try {
        const request = route.request();
        const url = new URL(request.url());
        if (!HOSTS.has(url.host)) return await route.abort('blockedbyclient');
        const headers = { 'access-control-allow-origin': '*' };
        if (url.origin === METRICS) {
          if (noise % 5 === 0) return await route.abort('blockedbyclient');
          if (noise % 7 === 0) return await route.fulfill({ status: 503, headers, body: 'collector busy' });
          return await route.fulfill({ status: 204, headers });
        }
        const rule = rules.find((r) => url.host === (r.host ?? new URL(ORIGIN).host)
          && (!r.path || url.pathname === r.path)
          && (!r.method || request.method() === r.method));
        if (rule?.abort) return await route.abort(rule.abort);
        if (rule?.delay) await sleep(rule.delay);
        const response = rule?.status
          ? { status: rule.status, contentType: rule.body.startsWith('{') ? 'application/json' : 'text/plain', body: rule.body }
          : handle(request.method(), url, request.postData() ? JSON.parse(request.postData()) : undefined);
        await route.fulfill({ ...response, headers });
      } catch (e) {
        // A delayed response can arrive after its context has been closed.
        if (!/closed/i.test(e.message)) throw e;
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(TIMEOUT);
    page.on('response', (response) => {
      const url = response.url();
      const status = response.status();
      const u = new URL(url);
      if (status < 400 && !u.pathname.startsWith('/api/') && u.origin !== FILES) return;
      const entry = { line: `${response.request().method()} ${label(url)} -> ${status}` };
      log.network.push(entry);
      pending.push(response.text().then((body) => { entry.line += ` ${clip(body, 60)}`; }, () => {}));
    });
    page.on('requestfailed', (request) => {
      log.network.push({ line: `${request.method()} ${label(request.url())} -> ${request.failure()?.errorText}` });
    });
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) log.console.push(clip(clean(m.text()), 90));
    });
    page.on('pageerror', (e) => log.console.push(clip(clean(`Uncaught ${e.message}`), 90)));
    try {
      await TESTS[name].run(driver(page, log), variant);
      return { passed: true };
    } catch (e) {
      await Promise.race([Promise.allSettled(pending), sleep(500)]);
      return {
        passed: false,
        evidence: {
          title: TESTS[name].title,
          error: clip(clean(e.message), 200),
          stack: frame(e.trace ?? e.stack ?? ''),
          code: log.code.slice(-5).join('\n'),
          steps: log.steps.slice(-6),
          network: log.network.slice(-3).map((x) => x.line),
          console: [...new Set(log.console)].slice(-2),
        },
      };
    }
  } finally {
    await context.close();
  }
}

async function runSuite(browser, faults, attempts, seed) {
  const entries = await Promise.all(Object.keys(TESTS).map(async (name) => [name, await Promise.all(
    Array.from({ length: attempts }, (_, i) => limited(() => attempt(browser, name, faults, i + 1, seed))),
  )]));
  return Object.fromEntries(entries);
}

const pattern = (runs) => runs.map((r) => (r.passed ? 'P' : 'F')).join('');
const expectedPattern = (faults, name, attempts) => {
  const fault = faults.find((f) => f.tests.includes(name));
  return Array.from({ length: attempts }, (_, i) => (fault && (!fault.on || fault.on.includes(i + 1)) ? 'F' : 'P')).join('');
};

// Compares every test with its expected pattern and returns a compact record.
function verify(checks, scope, results, faults, attempts) {
  const failing = {};
  for (const [name, runs] of Object.entries(results)) {
    const actual = pattern(runs);
    const expected = expectedPattern(faults, name, attempts);
    if (actual !== expected) {
      checks.unexpected.push({ scope, test: name, expected, actual, error: runs.find((r) => !r.passed)?.evidence.error });
    }
    if (actual.includes('F')) failing[name] = actual;
  }
  const all = Object.values(results).flat();
  const passed = all.filter((r) => r.passed).length;
  return { attempts: all.length, passed, failed: all.length - passed, failing };
}

async function main() {
  const [outArg] = process.argv.slice(2);
  if (!outArg) {
    console.error('Usage: node challenge/lab.mjs <output-directory>');
    process.exitCode = 2;
    return;
  }
  const out = resolve(outArg);
  await mkdir(out, { recursive: true });

  const started = Date.now();
  const checks = { schema: 1, ok: false, controls: null, solo: [], batches: [], unexpected: [] };
  const items = [];
  const cases = [];
  const batches = [];
  const browser = await chromium.launch();
  try {
    const controls = await runSuite(browser, [], ATTEMPTS, 'control');
    checks.controls = { tests: Object.keys(TESTS).length, ...verify(checks, 'control', controls, [], ATTEMPTS) };

    // Faults run only against a clean baseline.
    if (!checks.unexpected.length) {
      checks.solo = await Promise.all(Object.entries(FAULTS).map(async ([name, fault]) => {
        // Intermittent faults need all attempts; constant faults need one.
        const attempts = fault.on ? ATTEMPTS : 1;
        const results = await runSuite(browser, [fault], attempts, `solo/${name}`);
        return { fault: name, ...verify(checks, name, results, [fault], attempts) };
      }));
      console.log(`solo: ${checks.solo.length} faults checked`);

      for (const names of BATCHES) {
        const key = names.join('+');
        const faults = names.map((name) => FAULTS[name]);
        const results = await runSuite(browser, faults, ATTEMPTS, `batch/${key}`);
        checks.batches.push({ faults: names, ...verify(checks, key, results, faults, ATTEMPTS) });
        const together = [];
        for (const name of names) {
          const ids = [];
          for (const test of FAULTS[name].tests) {
            const runs = results[test];
            const failed = runs.find((r) => !r.passed);
            if (!failed) continue;
            const id = hash(`harbor/item/${key}/${test}`).slice(0, 12);
            ids.push(id);
            items.push({ id, ...failed.evidence, attempts: runs.map((r) => (r.passed ? 'pass' : 'fail')) });
          }
          together.push(...ids);
          cases.push({ id: hash(`harbor/case/${name}`).slice(0, 8), ids: ids.sort(), cause: FAULTS[name].cause, summary: FAULTS[name].summary });
        }
        batches.push(together.sort());
      }
    }
  } finally {
    await browser.close();
  }

  // Sorting by hash keeps neighbouring entries from revealing a shared cause.
  items.sort((a, b) => a.id.localeCompare(b.id));
  cases.sort((a, b) => a.id.localeCompare(b.id));
  batches.sort((a, b) => String(a).localeCompare(String(b)));
  const averageChars = items.length ? Math.round(items.reduce((n, i) => n + JSON.stringify(i).length, 0) / items.length) : 0;
  checks.evidence = { items: items.length, averageChars };
  checks.seconds = Math.round((Date.now() - started) / 1000);
  if (averageChars >= MAX_AVERAGE_CHARS) {
    checks.unexpected.push({ scope: 'evidence', expected: `< ${MAX_AVERAGE_CHARS} chars on average`, actual: averageChars });
  }
  checks.ok = checks.unexpected.length === 0;

  const save = (file, data) => writeFile(join(out, file), `${JSON.stringify(data, null, 1)}\n`);
  await save('checks.json', checks);
  if (!checks.ok) {
    console.error('Unexpected results; evidence.json, key.json and batches.json were not written:');
    console.error(JSON.stringify(checks.unexpected, null, 1));
    process.exitCode = 1;
    return;
  }
  await save('evidence.json', { schema: 1, items });
  await save('key.json', { cases });
  await save('batches.json', batches);
  console.log(`${cases.length} cases, ${items.length} items, ${averageChars} chars per item, ${checks.seconds}s`);
}

await main();
