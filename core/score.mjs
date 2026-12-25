// Scores a response against the separate key. Conventions: core/README.md.
import { assert, assertShape, isListOf, isText, validateResponse } from './investigate.mjs';

const KEY_CAUSES = ['product', 'test', 'infrastructure'];

function validateKey(bundle, key) {
  assertShape(key, ['cases'], 'key');
  assert(Array.isArray(key.cases) && key.cases.length > 0, 'key: cases must be a non-empty array');
  const known = new Set(bundle.items.map((item) => item.id));
  const used = new Set();
  const caseIds = new Set();
  for (const [index, entry] of Array.from(key.cases).entries()) {
    const where = `key.cases[${index}]`;
    assertShape(entry, ['id', 'cause', 'summary', 'ids'], where);
    assert(isText(entry.id) && !caseIds.has(entry.id), `${where}.id: expected a unique non-empty string`);
    caseIds.add(entry.id);
    assert(KEY_CAUSES.includes(entry.cause), `${where}.cause: invalid cause`);
    assert(isText(entry.summary), `${where}.summary: expected non-empty text`);
    assert(isListOf(entry.ids, isText) && entry.ids.length > 0, `${where}.ids: expected a non-empty array of ids`);
    for (const id of entry.ids) {
      assert(known.has(id), `${where}.ids: unknown id`);
      assert(!used.has(id), `${where}.ids: duplicate id`);
      used.add(id);
    }
  }
  assert(used.size === known.size, `key: ${known.size - used.size} item id(s) not assigned to a case`);
}

export function score(bundle, key, response) {
  validateResponse(bundle, response);
  validateKey(bundle, key);

  const predicted = new Map();
  response.groups.forEach((group, index) => {
    for (const id of group.ids) predicted.set(id, { group: index, cause: group.cause });
  });

  const byCause = Object.fromEntries(KEY_CAUSES.map((cause) => [cause, { correct: 0, total: 0, accuracy: null }]));
  const actual = new Map();
  let correct = 0;
  for (const entry of key.cases) {
    const right = entry.ids.every((id) => predicted.get(id).cause === entry.cause);
    byCause[entry.cause].total += 1;
    if (right) {
      byCause[entry.cause].correct += 1;
      correct += 1;
    }
    for (const id of entry.ids) actual.set(id, entry.id);
  }
  for (const tally of Object.values(byCause)) {
    if (tally.total) tally.accuracy = tally.correct / tally.total;
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  const ids = bundle.items.map((item) => item.id);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const together = predicted.get(ids[i]).group === predicted.get(ids[j]).group;
      const same = actual.get(ids[i]) === actual.get(ids[j]);
      if (together && same) tp += 1;
      else if (together) fp += 1;
      else if (same) fn += 1;
    }
  }
  const pairPrecision = tp + fp ? tp / (tp + fp) : 1;
  const pairRecall = tp + fn ? tp / (tp + fn) : 1;
  const pairF1 = pairPrecision + pairRecall ? (2 * pairPrecision * pairRecall) / (pairPrecision + pairRecall) : 0;

  const total = key.cases.length;
  return { correct, total, accuracy: correct / total, pairPrecision, pairRecall, pairF1, tp, fp, fn, byCause };
}
