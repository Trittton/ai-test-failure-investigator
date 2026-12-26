import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { contextFor, retrieve } from '../rag/retrieve.mjs';

const PAST = '2026-01-01T00:00:00Z';
const FAILED = '2026-06-01T00:00:00Z';
const LATER = '2026-07-01T00:00:00Z';
const hex = (n) => n.toString(16).padStart(10, '0');
const text = (value) => (Array.isArray(value) ? value : [value]);

// The step "Test" is a stopword, so it never adds overlap by itself.
const rec = (n, diagnostic, { repo = `org/r${n}`, at = PAST, step = 'Test', context = [], environment = [], fix = `fix ${n}` } = {}) => ({
  repo, resolvedAt: at, fix, input: { id: hex(n), step, diagnostic: text(diagnostic), context, environment },
});
const ask = (diagnostic, { repo = 'me/app', failedAt = FAILED, step = 'Test', context = [], environment = [], id = hex(999) } = {}) => ({
  repo, failedAt, input: { id, step, diagnostic: text(diagnostic), context, environment },
});
const ids = (hits) => hits.map((hit) => hit.id);

const QUERY = 'resolver deadlock while fetching registry manifest';
const RARE = 'deadlock detected in resolver thread';
const COMMON = 'fetching registry mirror slowly';

test('returns a related earlier failure with its overlap terms and a rounded score', () => {
  const history = [
    rec(1, 'error while loading shared libraries: libatomic.so.1: cannot open shared object file: No such file or directory'),
    rec(2, 'scripts/build_driver.sh: line 156: unzip: command not found'),
  ];
  const hits = retrieve(ask('node: error while loading shared libraries: libatomic.so.1'), history);
  assert.equal(hits.length, 1);
  assert.deepEqual(Object.keys(hits[0]), ['id', 'score', 'terms']);
  assert.equal(hits[0].id, hex(1));
  assert.ok(hits[0].score > 0);
  assert.equal(hits[0].score, Math.round(hits[0].score * 1000) / 1000);
  assert.deepEqual([...hits[0].terms].sort(), ['libatomic', 'libraries', 'loading', 'shared']);
});

test('keeps only records resolved strictly before the failure', () => {
  const history = [
    rec(1, 'resolver deadlock alpha', { at: FAILED }),
    rec(2, 'resolver deadlock bravo', { at: LATER }),
    rec(3, 'resolver deadlock charlie', { at: '2026-05-31T23:59:59.999Z' }),
    rec(4, 'resolver deadlock delta', { at: '2026-06-01T01:00:00+02:00' }),
  ];
  assert.deepEqual(ids(retrieve(ask(QUERY), history)), [hex(3), hex(4)]);
});

test('future records change nothing, the same records in the past do', () => {
  const past = [rec(1, RARE), rec(2, COMMON)];
  const extra = (at) => [
    rec(3, `${QUERY} again`, { at }),
    rec(4, 'resolver deadlock everywhere', { at }),
    rec(5, 'resolver deadlock nightly', { at }),
  ];
  const base = retrieve(ask(QUERY), past);
  assert.equal(base.length, 2);
  assert.deepEqual(retrieve(ask(QUERY), [...extra(FAILED), ...past, ...extra(LATER).map((r, i) => ({ ...r, input: { ...r.input, id: hex(50 + i) } }))]), base);
  assert.notDeepEqual(retrieve(ask(QUERY), [...extra(PAST), ...past]), base);
});

test('rare shared terms outrank common ones', () => {
  const history = [
    rec(1, 'fetching registry alpha'),
    rec(2, 'fetching registry bravo'),
    rec(3, 'fetching registry charlie'),
    rec(4, COMMON),
    rec(5, RARE),
  ];
  const hits = retrieve(ask(QUERY), history);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, hex(5));
  assert.deepEqual(hits[0].terms, ['deadlock', 'resolver']);
  assert.ok(hits[0].score > hits[1].score);
});

test('generic CI boilerplate does not produce a hit', () => {
  const step = 'Run npm run test';
  const history = [
    rec(1, '##[error]Process completed with exit code 2.', { step }),
    rec(2, 'Error: tests failed with exit code 1', { step, context: ['npm ERR! Test failed. See above for more details.'] }),
  ];
  assert.deepEqual(retrieve(ask(['##[error]Process completed with exit code 1.', 'npm ERR! Test failed'], { step }), history), []);
});

test('no hit is a valid result', () => {
  assert.deepEqual(retrieve(ask(QUERY), []), []);
  // One shared term is below the minimum overlap.
  assert.deepEqual(retrieve(ask('libatomic missing on runner'), [rec(1, 'libatomic present twice')]), []);
  // The same step name with unrelated diagnostics is not evidence.
  const step = 'Compile widgets bundle';
  assert.deepEqual(retrieve(ask('segfault in linker', { step }), [rec(1, 'timeout contacting mirror', { step })]), []);
});

test('environment, fix and labels are never read', () => {
  const environment = ['resolver deadlock fetching registry manifest'];
  assert.deepEqual(retrieve(ask('segfault in linker', { environment }), [rec(1, 'timeout contacting mirror', { environment })]), []);

  const guarded = rec(1, RARE);
  for (const field of ['fix', 'outcome', 'labels', 'cause']) {
    Object.defineProperty(guarded, field, { enumerable: true, get() { throw new Error(`${field} was read`); } });
  }
  Object.defineProperty(guarded.input, 'environment', { enumerable: true, get() { throw new Error('environment was read'); } });
  assert.deepEqual(retrieve(ask(QUERY), [guarded]), retrieve(ask(QUERY), [rec(1, RARE, { fix: 'something else entirely' })]));
  assert.equal(retrieve(ask(QUERY), [guarded]).length, 1);
});

test('excludes the same repo, the same id and records without a repo', () => {
  const history = [
    rec(1, 'resolver deadlock alpha', { repo: ' Me/App ' }),
    { ...rec(2, 'resolver deadlock bravo'), repo: undefined },
    rec(999, 'resolver deadlock charlie'),
    rec(4, 'resolver deadlock delta'),
  ];
  assert.deepEqual(ids(retrieve(ask(QUERY), history)), [hex(4)]);
});

test('duplicate evidence is not returned', () => {
  const query = ask('src/app.py:206: error: Incompatible types in assignment');
  // Same diagnostic as the query apart from case, spacing and numbers.
  assert.deepEqual(retrieve(query, [rec(1, 'SRC/app.py:17:   error: incompatible types in   assignment')]), []);

  // The same diagnostic recorded twice in history takes one slot: the earliest resolved.
  const twin = 'mypy reports incompatible types in assignment for mapping';
  const history = [rec(3, twin, { at: '2026-03-01T00:00:00Z' }), rec(2, `${twin} `.toUpperCase(), { at: '2026-02-01T00:00:00Z' })];
  assert.deepEqual(ids(retrieve(query, history)), [hex(2)]);
});

test('malformed dates and records fail closed', () => {
  for (const failedAt of ['2026-02-29T12:00:00Z', '2026-04-31T12:00:00Z', 'yesterday', '2026-06-01', '2026-06-01T00:00:00', '', null, 1780272000000]) {
    assert.throws(() => retrieve(ask(QUERY, { failedAt }), [rec(1, RARE)]), TypeError);
  }
  assert.throws(() => retrieve(ask(QUERY, { repo: '' }), []), TypeError);
  assert.throws(() => retrieve(ask(QUERY), null), TypeError);

  const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf'];
  const dates = [null, 'soon', '2026-01-01', 1767225600000, undefined, '2026-13-45T00:00:00Z', '2026-01-01 00:00:00Z'];
  const history = [
    null, 'text', {}, [], { repo: 'org/x', resolvedAt: PAST },
    ...dates.map((at, i) => ({ ...rec(i + 1, `resolver deadlock ${words[i]}`), resolvedAt: at })),
    rec(20, RARE),
  ];
  assert.deepEqual(ids(retrieve(ask(QUERY), history)), [hex(20)]);
});

test('ranking is deterministic and independent of history order', () => {
  const history = [
    rec(3, 'resolver deadlock charlie'),
    rec(1, 'resolver deadlock alpha'),
    rec(2, 'resolver deadlock bravo'),
    rec(4, 'unzip utility missing'),
  ];
  const hits = retrieve(ask(QUERY), history);
  // Equal scores are ordered by id, and at most two hits are returned.
  assert.deepEqual(ids(hits), [hex(1), hex(2)]);
  assert.equal(hits[0].score, hits[1].score);
  assert.deepEqual(hits[0].terms, ['deadlock', 'resolver']);
  assert.deepEqual(retrieve(ask(QUERY), [...history].reverse()), hits);
  assert.deepEqual(retrieve(ask(QUERY), [...history.slice(2), ...history.slice(0, 2)]), hits);
  assert.deepEqual(retrieve(ask(QUERY), history), hits);
});

test('does not change the query or the history', () => {
  const history = [rec(1, RARE), rec(2, COMMON)];
  const query = ask(QUERY);
  const before = JSON.stringify([query, history]);
  retrieve(query, history);
  assert.equal(JSON.stringify([query, history]), before);
});

test('context follows hit order and stays bounded', () => {
  const history = [
    rec(1, [`resolver deadlock ${'x'.repeat(1000)}`, '   ', 'second   line', 'third', 'fourth'], { fix: 'word '.repeat(1000) }),
    rec(2, 'resolver deadlock bravo'),
    rec(3, 'resolver deadlock charlie'),
  ];
  const hits = retrieve(ask(QUERY), history);
  assert.equal(hits.length, 2);

  const context = contextFor(hits, history);
  assert.deepEqual(ids(context), ids(hits));
  for (const item of context) {
    assert.deepEqual(Object.keys(item), ['id', 'diagnostic', 'fix']);
    assert.ok(item.diagnostic.length <= 2);
    assert.ok(item.diagnostic.every((line) => line.length <= 200));
    assert.ok(item.fix.length <= 300);
  }
  const long = contextFor([{ id: hex(1) }], history)[0];
  assert.equal(long.diagnostic.length, 2);
  assert.equal(long.diagnostic[0].length, 200);
  assert.equal(long.diagnostic[1], 'second line');
  assert.equal(long.fix.length, 300);
  assert.deepEqual(contextFor([{ id: hex(2) }], history), [{ id: hex(2), diagnostic: ['resolver deadlock bravo'], fix: 'fix 2' }]);

  assert.deepEqual(ids(contextFor([...hits].reverse(), history)), ids(hits).reverse());
  assert.deepEqual(ids(contextFor([{ id: hex(3) }, { id: hex(2) }, { id: hex(1) }], history)), [hex(3), hex(2)]);
  assert.deepEqual(contextFor([{ id: hex(77) }], history), []);
  assert.deepEqual(contextFor([], history), []);
  // An id that occurs twice is ambiguous, so it is skipped.
  assert.deepEqual(contextFor([{ id: hex(2) }], [...history, rec(2, 'another record', { at: LATER })]), []);
  // A fix that is not text is not passed on.
  assert.equal(contextFor([{ id: hex(2) }], [{ ...rec(2, 'resolver deadlock bravo'), fix: { secret: true } }])[0].fix, '');
});

test('accepts the recorded CI inputs as they are', () => {
  const inputs = JSON.parse(readFileSync(new URL('../records/ci/inputs.json', import.meta.url), 'utf8'));
  const history = inputs.map((input, i) => ({ repo: `org/r${i}`, resolvedAt: PAST, input, fix: `fix ${i}` }));
  for (const input of inputs) {
    const hits = retrieve({ repo: 'me/app', failedAt: FAILED, input }, history);
    assert.ok(hits.length <= 2);
    assert.ok(!ids(hits).includes(input.id));
    assert.equal(contextFor(hits, history).length, hits.length);
  }
  // Two type-check failures of the same package, recorded under different repos here.
  const query = inputs.find((input) => input.id === '15281af457');
  const hits = retrieve({ repo: 'me/app', failedAt: FAILED, input: query }, history);
  assert.equal(hits[0].id, '44910ce99d');
});
