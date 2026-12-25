#!/usr/bin/env node
// Usage: node field/collect.mjs <output-directory>
// The probe format and the validation rules are described in field/CONTRACT.md.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ATTEMPTS = 3;
const TIMEOUT = 10_000;
const FIELD = dirname(fileURLToPath(import.meta.url));
const PROBES = join(FIELD, 'probes');
const DEPS = join(FIELD, 'deps');
const MANIFEST = join(DEPS, 'package.json');
const requireDep = nodeModule.createRequire(MANIFEST);

// import() resolves from the importing file, so ESM-only dependencies need a
// hook that moves resolution into field/deps.
const PREFIX = 'field-dep:';
nodeModule.registerHooks?.({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith(PREFIX)) return nextResolve(specifier, context);
    return nextResolve(specifier.slice(PREFIX.length), { ...context, parentURL: pathToFileURL(MANIFEST).href });
  },
});
const ESM_ONLY = new Set(['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE', 'ERR_PACKAGE_PATH_NOT_EXPORTED']);

const errors = [];
const fail = (where, message, cause) => {
  const detail = cause === undefined ? '' : `\n${cause?.stack ?? String(cause)}`;
  errors.push(`${where}: ${message}${detail}`);
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isPrimitive = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v);
const show = (v) => (typeof v === 'string' ? JSON.stringify(v) : String(v));

// Published strings must not reveal stack traces or directories of this machine.
const slashes = (s) => s.replace(/\\+/g, '/').toLowerCase();
const LOCAL = [dirname(FIELD), homedir() + sep, tmpdir() + sep].map(slashes).filter((p) => p.length > 3);
const leaks = (v) => typeof v === 'string'
  && (/(^|\n)\s+at .*:\d+:\d+\)?/.test(v) || LOCAL.some((p) => slashes(v).includes(p)));

function isGitHubLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === 'github.com' && !url.username && !url.password
      && /^\/[^/]+\/[^/]+\/(issues|pull|commit|compare|releases)\/./.test(url.pathname);
  } catch {
    return false;
  }
}

// Returns true when the metadata of one case is complete enough to run it.
function validate(probe, where) {
  const before = errors.length;
  if (!isObject(probe)) {
    fail(where, 'probe must be an object');
    return false;
  }
  const text = (object, key, label) => {
    if (!isText(object[key])) fail(where, `${label} must be a non-empty string`);
    else if (leaks(object[key])) fail(where, `${label} contains a stack trace or local path`);
  };
  const primitive = (object, key, label) => {
    if (!isPrimitive(object[key])) fail(where, `${label} must be null, a string, a finite number or a boolean`);
    else if (leaks(object[key])) fail(where, `${label} contains a stack trace or local path`);
  };
  const test = (object, label) => {
    if (!isObject(object)) return fail(where, `${label} must be an object`);
    text(object, 'title', `${label}.title`);
    text(object, 'code', `${label}.code`);
    primitive(object, 'expected', `${label}.expected`);
    if (typeof object.run !== 'function') fail(where, `${label}.run must be a function`);
  };

  for (const key of ['id', 'package', 'before', 'after', 'issue', 'summary']) text(probe, key, key);
  if (isText(probe.id) && !/^[a-z0-9][a-z0-9._-]*$/.test(probe.id)) fail(where, 'id may only use a-z, 0-9, ".", "_" and "-"');
  for (const key of ['before', 'after']) {
    if (isText(probe[key]) && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(probe[key])) {
      fail(where, `${key} must be an exact version`);
    }
  }
  if (isText(probe.before) && probe.before === probe.after) fail(where, 'before and after must differ');
  if (isText(probe.issue) && !isGitHubLink(probe.issue)) {
    fail(where, 'issue must be an https://github.com link to an issue, pull request, commit, comparison or release');
  }

  if (!Array.isArray(probe.checks) || probe.checks.length < 2) fail(where, 'checks must contain at least two real checks');
  if (Array.isArray(probe.checks)) probe.checks.forEach((check, i) => test(check, `checks[${i}]`));

  const { control } = probe;
  test(control, 'control');
  if (isObject(control)) {
    text(control, 'reason', 'control.reason');
    primitive(control, 'correct', 'control.correct');
    if (control.expected === control.correct) fail(where, 'control.expected must be wrong, so it cannot equal control.correct');
  }
  return errors.length === before;
}

async function load(probe, side) {
  const alias = `${probe.id}-${side}`;
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const declared = manifest.dependencies?.[alias] ?? manifest.devDependencies?.[alias];
  const wanted = `npm:${probe.package}@${probe[side]}`;
  if (declared !== wanted) throw new Error(`field/deps/package.json must declare "${alias}": "${wanted}", found ${show(declared)}`);
  const installed = JSON.parse(await readFile(join(DEPS, 'node_modules', alias, 'package.json'), 'utf8'));
  if (installed.name !== probe.package || installed.version !== probe[side]) {
    throw new Error(`${alias}: expected ${probe.package}@${probe[side]}, installed ${installed.name}@${installed.version}`);
  }
  try {
    return requireDep(alias);
  } catch (error) {
    if (!ESM_ONLY.has(error.code)) throw error;
    if (!nodeModule.registerHooks) throw new Error(`${alias} is ESM-only; use Node.js 22.15 or newer`, { cause: error });
    return import(PREFIX + alias);
  }
}

async function runOnce(test, lib) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no result after ${TIMEOUT}ms`)), TIMEOUT);
  });
  try {
    return await Promise.race([test.run(lib), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Returns the values of all attempts, or undefined if any of them is unusable.
async function sample(test, lib, where) {
  const values = [];
  for (let n = 1; n <= ATTEMPTS; n++) {
    try {
      const value = await runOnce(test, lib);
      if (!isPrimitive(value)) {
        fail(where, `attempt ${n} returned a non-primitive or non-finite value (${typeof value}: ${String(value)})`);
        return;
      }
      if (leaks(value)) {
        fail(where, `attempt ${n} returned a stack trace or local path: ${show(value)}`);
        return;
      }
      values.push(value);
    } catch (error) {
      fail(where, `attempt ${n} threw`, error);
      return;
    }
  }
  if (values.some((v) => v !== values[0])) {
    fail(where, `nondeterministic output: ${values.map(show).join(', ')}`);
    return;
  }
  return values;
}

const symptomId = ({ code, title }) => createHash('sha256').update(`${code}\0${title}`).digest('hex').slice(0, 12);

async function collect() {
  const cases = [];
  const caseIds = new Map();
  const symptomIds = new Map();
  const claim = (seen, id, where, kind) => {
    if (seen.has(id)) fail(where, `duplicate ${kind} "${id}", already used by ${seen.get(id)}`);
    else seen.set(id, where);
    return seen.get(id) === where;
  };

  let files = [];
  try {
    files = (await readdir(PROBES)).filter((f) => f.endsWith('.mjs')).sort();
  } catch (error) {
    fail('field/probes', 'cannot read the directory', error);
  }

  let found = 0;
  for (const file of files) {
    let probes;
    try {
      ({ probes } = await import(pathToFileURL(join(PROBES, file)).href));
    } catch (error) {
      fail(file, 'import failed', error);
      continue;
    }
    if (!Array.isArray(probes)) {
      fail(file, 'must export an array named "probes"');
      continue;
    }
    for (const [index, probe] of probes.entries()) {
      found++;
      const where = `${file} ${isText(probe?.id) ? probe.id : `probes[${index}]`}`;
      if (!validate(probe, where) || !claim(caseIds, probe.id, where, 'case id')) continue;

      const tests = [...probe.checks, probe.control];
      const labels = [...probe.checks.map((_, i) => `checks[${i}]`), 'control'];
      const ids = tests.map(symptomId);
      const unique = ids.map((id, i) => claim(symptomIds, id, `${where} ${labels[i]}`, 'code and title (id)'));
      if (unique.includes(false)) continue;

      const libs = {};
      for (const side of ['before', 'after']) {
        try {
          libs[side] = await load(probe, side);
        } catch (error) {
          fail(where, `cannot load the "${side}" package`, error);
        }
      }
      if (!('before' in libs) || !('after' in libs)) continue;

      const checks = [];
      for (const [i, check] of probe.checks.entries()) {
        const { title, code, expected } = check;
        const label = `${where} checks[${i}]`;
        const before = await sample(check, libs.before, `${label} before`);
        const after = await sample(check, libs.after, `${label} after`);
        if (before && before[0] === expected) fail(label, `must fail on ${probe.before}, but returned the expected ${show(expected)}`);
        if (after && after[0] !== expected) fail(label, `must pass on ${probe.after}: expected ${show(expected)}, received ${show(after[0])}`);
        checks.push({ id: ids[i], title, code, expected, before, after });
      }

      const { title, code, expected, correct, reason } = probe.control;
      const after = await sample(probe.control, libs.after, `${where} control after`);
      if (after && after[0] !== correct) {
        fail(`${where} control`, `correct value is ${show(correct)}, but ${probe.after} returned ${show(after[0])}`);
      }

      cases.push({
        id: probe.id,
        package: probe.package,
        before: probe.before,
        after: probe.after,
        issue: probe.issue,
        summary: probe.summary,
        checks,
        control: { id: ids.at(-1), title, code, expected, correct, reason, after },
      });
    }
  }
  if (!found) fail('field/probes', 'no probes found');
  return cases;
}

async function main() {
  const [outArg, ...extra] = process.argv.slice(2);
  if (!outArg || extra.length) {
    console.error('Usage: node field/collect.mjs <output-directory>');
    return 2;
  }
  const cases = await collect();
  if (errors.length) {
    console.error(`${errors.length} error(s); corpus.json was not written.\n\n${errors.join('\n\n')}`);
    return 1;
  }
  const out = resolve(outArg);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'corpus.json'), `${JSON.stringify({ schema: 1, cases }, null, 1)}\n`);
  console.log(`${cases.length} case(s), ${cases.reduce((n, c) => n + c.checks.length, 0)} check(s), ${cases.length} control(s)`);
  return 0;
}

const code = await main().catch((error) => {
  console.error(error);
  return 1;
});
// A dependency may leave timers or sockets open; flush output, then exit.
process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
