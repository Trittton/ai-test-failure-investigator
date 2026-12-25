// Reproduces two real, non-security upstream bugs with released npm versions.
// Standalone external validity probes: never pooled with the synthetic score.
// Usage: node challenge/upstream.mjs OUTDIR (see UPSTREAM.md). Examples are original.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { validateBundle } from '../core/investigate.mjs';

const RUNS = 3;
const require = createRequire(new URL('./upstream/package.json', import.meta.url));

function loadDayjs(alias) {
  const dayjs = require(alias);
  // UTC mode keeps the observed offset independent of the machine's time zone.
  dayjs.extend(require(`${alias}/plugin/utc`));
  return dayjs;
}

const formatExample = (title, pattern, expected) => ({
  title,
  code: `dayjs.utc('2024-03-05T12:00:00Z').format('${pattern}')`,
  steps: ['create a UTC date for 2024-03-05 12:00', `format it with the pattern ${pattern}`],
  expected,
  run: (dayjs) => dayjs.utc('2024-03-05T12:00:00Z').format(pattern),
});

// Interval bounds are epoch milliseconds.
const overlapExample = (title, left, right) => ({
  title,
  code: `areIntervalsOverlapping(\n  { start: ${left[0]}, end: ${left[1]} },\n  { start: ${right[0]}, end: ${right[1]} },\n)`,
  steps: [`build an interval from ${left[0]} to ${left[1]}`, `build an interval from ${right[0]} to ${right[1]}`,
    'check whether the two intervals overlap'],
  expected: true,
  run: (dates) => dates.areIntervalsOverlapping(
    { start: left[0], end: left[1] },
    { start: right[0], end: right[1] },
  ),
});

const BUGS = [
  {
    caseId: 'unsupported-year-token',
    package: 'dayjs',
    before: { alias: 'day-before', version: '1.11.20' },
    after: { alias: 'day-after', version: '1.11.21' },
    issue: 'https://github.com/iamkun/dayjs/issues/3015',
    fix: 'https://github.com/iamkun/dayjs/pull/3016',
    summary: 'Formatting renders the unsupported token Y as the time zone offset instead of leaving it literal.',
    load: loadDayjs,
    examples: [
      formatExample('unsupported single year letter stays literal', '[Build] Y', 'Build Y'),
      formatExample('single Y between supported fields', 'MM/Y/DD', '03/Y/05'),
    ],
  },
  {
    caseId: 'interval-bound-ordering',
    package: 'date-fns',
    before: { alias: 'dates-before', version: '3.0.5' },
    after: { alias: 'dates-after', version: '3.0.6' },
    issue: 'https://github.com/date-fns/date-fns/issues/3614',
    fix: 'https://github.com/date-fns/date-fns/pull/3628',
    summary: 'areIntervalsOverlapping orders interval bounds lexicographically, so bounds with different digit counts are swapped.',
    load: (alias) => require(alias),
    examples: [
      overlapExample('interval nested inside another overlaps it', [900, 1100], [950, 1050]),
      overlapExample('short booking within a longer window overlaps it', [8000, 12000], [9000, 9500]),
    ],
  },
];

// Opaque and stable: a digest that carries no readable case or version label.
const opaqueId = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);

function load(bug, side) {
  const { alias, version } = bug[side];
  const installed = require(`${alias}/package.json`).version;
  assert.equal(installed, version, `${alias}: expected ${bug.package}@${version}, found ${installed}`);
  return bug.load(alias);
}

const observe = (example, library) => Array.from({ length: RUNS }, () => example.run(library));

function reproduce() {
  const items = [];
  const cases = [];
  const checks = [];
  for (const bug of BUGS) {
    const before = load(bug, 'before');
    const after = load(bug, 'after');
    const ids = [];
    const examples = [];
    for (const example of bug.examples) {
      const id = opaqueId(example.code);
      const observedBefore = observe(example, before);
      const observedAfter = observe(example, after);
      for (const value of observedBefore) {
        assert.notStrictEqual(value, example.expected, `${bug.caseId}: "${example.title}" did not fail before the fix`);
      }
      for (const value of observedAfter) {
        assert.strictEqual(value, example.expected, `${bug.caseId}: "${example.title}" did not pass after the fix`);
      }
      // The bundle holds only what a failing run shows.
      items.push({
        id,
        title: example.title,
        error: `expected ${JSON.stringify(example.expected)}, received ${JSON.stringify(observedBefore[0])}`,
        stack: '',
        code: example.code,
        steps: example.steps,
        network: [],
        console: [],
        attempts: observedBefore.map((value) => (value === example.expected ? 'pass' : 'fail')),
      });
      ids.push(id);
      examples.push({
        id, title: example.title, code: example.code, expected: example.expected,
        before: observedBefore, after: observedAfter,
      });
    }
    cases.push({ id: bug.caseId, ids, cause: 'product', summary: bug.summary });
    checks.push({
      id: bug.caseId,
      package: bug.package,
      before: bug.before.version,
      after: bug.after.version,
      issue: bug.issue,
      fix: bug.fix,
      examples,
    });
  }
  // Sorting by opaque id keeps item order from revealing the grouping.
  items.sort((a, b) => a.id.localeCompare(b.id));
  return {
    evidence: validateBundle({ schema: 1, items }),
    key: { cases },
    checks: { node: process.version, runs: RUNS, cases: checks },
  };
}

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: node challenge/upstream.mjs OUTDIR');
  process.exit(2);
}

// Every assertion runs before anything is written.
const outputs = reproduce();
const outDir = resolve(args[0]);
mkdirSync(outDir, { recursive: true });
for (const [name, value] of Object.entries(outputs)) {
  writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(value, null, 1)}\n`);
}
console.log(`Reproduced ${outputs.key.cases.length} upstream bugs (${outputs.evidence.items.length} failing examples).`);
