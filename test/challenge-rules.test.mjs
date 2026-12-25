import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { improvedRules } from '../challenge/rules.mjs';
import { rules } from '../core/investigate.mjs';
import { score } from '../core/score.mjs';

const item = (id, fields = {}) => ({
  id, title: 'a check', error: '', stack: '', code: '',
  steps: [], network: [], console: [], attempts: ['fail'], ...fields,
});
const run = (...items) => improvedRules({ schema: 1, items }).groups;
const causeOf = (fields) => run(item('a', fields))[0].cause;
const mismatch = (selector, expected, received) => `${selector}: expected '${expected}', received '${received}' after 100ms`;

test('a browser timeout is infrastructure', () => {
  assert.equal(causeOf({ network: ['GET /api/a -> net::ERR_TIMED_OUT'] }), 'infrastructure');
});

test('network and service failures on different endpoints stay apart', () => {
  for (const outcome of ['net::ERR_TIMED_OUT', '502 Bad Gateway']) {
    const groups = run(
      item('a', { network: [`GET /api/a -> ${outcome}`] }),
      item('b', { network: [`GET /api/b -> ${outcome}`] }),
      item('c', { network: [`GET /api/a -> ${outcome}`] }),
    );
    assert.deepEqual(groups.map((g) => g.ids), [['a', 'c'], ['b']]);
  }
});

test('a 500 is split by what the response says', () => {
  assert.equal(causeOf({ network: ['GET /api/a -> 500 {"reason":"database unavailable"}'] }), 'infrastructure');
  assert.equal(causeOf({ network: ['GET /api/a -> 500 {"reason":"cannot read price"}'] }), 'product');
});

test('submitting before filling a required field is a test fault', () => {
  const fields = {
    error: mismatch('#done', 'Saved', ''),
    code: "await page.click('#send')\nawait page.fill('#email', 'x@example.test')",
    network: ['POST /api/a -> 400 {"reason":"Email is required"}'],
  };
  assert.equal(causeOf(fields), 'test');
  // A negative check that never fills the field is not an ordering fault.
  assert.notEqual(causeOf({ ...fields, code: "await page.click('#send')" }), 'test');
});

test('a hard-coded generated identifier is a test fault', () => {
  assert.equal(causeOf({
    error: mismatch('#done', 'Ticket T-100 created', 'Ticket T-101 created'),
    code: "await expect(page.locator('#done')).toHaveText('Ticket T-100 created')",
    network: ['POST /api/tickets -> 201 {"id":"T-101"}'],
  }), 'test');
});

test('weak evidence is unknown and unknown items are not merged', () => {
  assert.equal(causeOf({ error: mismatch('#note', 'Your basket is empty', 'Your cart is empty') }), 'unknown');
  assert.equal(causeOf({ error: mismatch('#n', '2', '1'), attempts: ['pass', 'fail'] }), 'unknown');
  assert.equal(run(item('a', { error: 'Timeout' }), item('b', { error: 'Timeout' })).length, 2);
});

test('selectors and values that differ only in digits are not merged', () => {
  const groups = run(
    item('a', { error: mismatch('#price-1', '5', '6') }),
    item('b', { error: mismatch('#price-2', '5', '6') }),
  );
  assert.equal(groups.length, 2);
});

test('public v1 records: valid output, no fewer correct causes than v1 rules', async () => {
  for (const split of ['dev', 'eval']) {
    const load = async (name) => JSON.parse(await readFile(new URL(`../records/${split}/${name}.json`, import.meta.url), 'utf8'));
    const bundle = await load('evidence');
    const key = await load('key');
    const before = score(bundle, key, rules(bundle));
    const after = score(bundle, key, improvedRules(bundle));
    assert.ok(after.correct >= before.correct, `${split}: ${after.correct} < ${before.correct}`);
  }
});
