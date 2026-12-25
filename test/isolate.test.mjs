import test from 'node:test';
import assert from 'node:assert/strict';
import { read, inputs, baselines } from '../challenge/protocol.mjs';
import { validateResponse } from '../core/investigate.mjs';
import { partition, combine, compare } from '../field/isolate.mjs';

const { bundle, key } = inputs('challenge');
const batches = JSON.parse(read('records/challenge/batches.json'));
const ids = (rows) => rows.map((row) => row.id);

const group = (list, cause) => ({ ids: list, cause, hypothesis: '?', evidence: ['?'], nextCheck: '?' });
// One group per symptom, answered from the key unless overridden.
const answer = (overrides = {}) => ({
  groups: key.cases.flatMap((entry) => entry.ids.map((id) => group([id], overrides[id] ?? entry.cause))),
});

test('partition is an exact, order-preserving, unlabelled cover of the real evidence', () => {
  const snapshot = structuredClone({ bundle, batches });
  const parts = partition(bundle, batches);
  assert.equal(parts.length, 14);
  parts.forEach((part, i) => {
    assert.deepEqual(Object.keys(part), ['schema', 'items']);
    assert.deepEqual(part.items, bundle.items.filter((item) => batches[i].includes(item.id)));
  });
  assert.deepEqual(parts.flatMap((part) => ids(part.items)).sort(), ids(bundle.items).sort());
  assert.deepEqual(partition(bundle, batches.map((batch) => [...batch].reverse())), parts);
  parts[0].items[0].attempts.push('pass');
  assert.deepEqual({ bundle, batches }, snapshot);
  assert.deepEqual(partition(bundle, [ids(bundle.items)]), [bundle]);
});

test('partition rejects anything but an exact cover by non-empty batches', () => {
  const [first, ...rest] = batches;
  for (const bad of [
    null,
    [],
    rest,
    [...batches, []],
    [...batches, [first[0]]],
    [[...first, first[0]], ...rest],
    [[...first, 'nope'], ...rest],
    [first.join(), ...rest],
    Object.assign([...batches], { length: batches.length + 1 }),
  ]) assert.throws(() => partition(bundle, bad), TypeError);
  assert.throws(() => partition({ schema: 1, items: [bundle.items[0], bundle.items[0]] }, [[bundle.items[0].id]]), TypeError);
});

for (const [name, predict] of Object.entries(baselines)) {
  test(`${name} baseline combines across baskets and compares with its pooled run`, () => {
    const responses = partition(bundle, batches).map((part) => predict(part));
    const isolated = combine(bundle, batches, responses);
    assert.deepEqual(isolated.groups, responses.flatMap((response) => response.groups));
    assert.equal(validateResponse(bundle, isolated), isolated);

    const pooled = predict(bundle);
    const result = compare(key, pooled, isolated);
    for (const id of [...result.pooledOnly, ...result.isolatedOnly]) assert.ok(result.changed.includes(id));
    assert.ok(result.pooledOnly.every((id) => !result.isolatedOnly.includes(id)));
    assert.deepEqual(compare(key, isolated, pooled), {
      changed: result.changed, pooledOnly: result.isolatedOnly, isolatedOnly: result.pooledOnly,
    });
    assert.deepEqual(compare(key, pooled, pooled), { changed: [], pooledOnly: [], isolatedOnly: [] });
  });
}

test('combine validates each response against its own basket', () => {
  const parts = partition(bundle, batches);
  const good = parts.map((part) => ({ groups: [group(ids(part.items), 'unknown')] }));
  assert.equal(combine(bundle, batches, good).groups.length, 14);
  const swapped = [good[1], good[0], ...good.slice(2)];
  // Valid once flattened, but one group spans two baskets.
  const crossing = [{ groups: [group([...ids(parts[0].items), ...ids(parts[1].items)], 'unknown')] },
    { groups: [] }, ...good.slice(2)];
  const omitted = [{ groups: [] }, ...good.slice(1)];
  for (const bad of [null, good.slice(1), [...good, { groups: [] }], swapped, crossing, omitted,
    [undefined, ...good.slice(1)]]) {
    assert.throws(() => combine(bundle, batches, bad), TypeError);
  }
});

test('compare requires every symptom to match, unknown included', () => {
  const unknown = key.cases.find((entry) => entry.cause === 'unknown');
  const multi = key.cases.find((entry) => entry.cause !== 'unknown' && entry.ids.length > 1);
  const wrong = answer({ [unknown.ids[0]]: 'product', [multi.ids[0]]: 'unknown' });
  const expected = key.cases.filter((entry) => entry === unknown || entry === multi).map((entry) => entry.id);
  assert.deepEqual(compare(key, answer(), wrong), { changed: expected, pooledOnly: expected, isolatedOnly: [] });
  assert.deepEqual(compare(key, wrong, answer()), { changed: expected, pooledOnly: [], isolatedOnly: expected });

  // A change between two wrong causes is reported, but moves neither score.
  const [a, b] = ['product', 'test', 'infrastructure'].filter((cause) => cause !== multi.cause);
  assert.deepEqual(compare(key, answer({ [multi.ids[0]]: a }), answer({ [multi.ids[0]]: b })),
    { changed: [multi.id], pooledOnly: [], isolatedOnly: [] });
});

test('compare rejects malformed keys and responses', () => {
  const full = answer();
  const [first, ...rest] = key.cases;
  for (const bad of [
    null,
    { cases: [] },
    { cases: [first, first, ...rest] },
    { cases: [{ ...first, cause: 'other' }, ...rest] },
    { cases: [{ ...first, ids: [] }, ...rest] },
    { cases: [{ ...first, ids: rest[0].ids }, ...rest] },
  ]) assert.throws(() => compare(bad, full, full), TypeError);
  const short = { groups: full.groups.slice(1) };
  assert.throws(() => compare(key, short, full), TypeError);
  assert.throws(() => compare(key, full, short), TypeError);
  assert.throws(() => compare({ cases: rest }, full, full), TypeError);
});
