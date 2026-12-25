// Isolated-basket investigation: split the evidence, merge the answers, compare with a pooled run.
// partition and combine never see the key. Only compare reads it, after the predictions exist.
import { assert, isListOf, isText, validateBundle, validateResponse, CAUSES } from '../core/investigate.mjs';

// One bundle per batch, in batch order. Items keep their original relative order
// and carry nothing that names the batch.
export function partition(bundle, batches) {
  validateBundle(bundle);
  assert(Array.isArray(batches), 'batches: expected an array');
  const known = new Set(bundle.items.map((item) => item.id));
  const used = new Set();
  const sets = Array.from(batches).map((batch, index) => {
    const where = `batches[${index}]`;
    assert(isListOf(batch, isText) && batch.length > 0, `${where}: expected a non-empty array of ids`);
    for (const id of batch) {
      assert(known.has(id), `${where}: unknown id`);
      assert(!used.has(id), `${where}: duplicate id`);
      used.add(id);
    }
    return new Set(batch);
  });
  assert(used.size === known.size, `batches: ${known.size - used.size} item id(s) not covered`);
  return sets.map((ids) => ({
    schema: bundle.schema,
    items: structuredClone(bundle.items.filter((item) => ids.has(item.id))),
  }));
}

// responses[i] answers partition(bundle, batches)[i]. Groups never merge across baskets.
export function combine(bundle, batches, responses) {
  const parts = partition(bundle, batches);
  assert(Array.isArray(responses) && responses.length === parts.length,
    `responses: expected an array of ${parts.length}`);
  const groups = parts.flatMap((part, index) => validateResponse(part, responses[index]).groups);
  return validateResponse(bundle, structuredClone({ groups }));
}

// The response contract is defined against a bundle, so build an empty one from the key ids.
function stubBundle(key) {
  assert(Array.isArray(key?.cases) && key.cases.length > 0, 'key: cases must be a non-empty array');
  const caseIds = new Set();
  const items = Array.from(key.cases).flatMap((entry, index) => {
    const where = `key.cases[${index}]`;
    assert(isText(entry?.id) && !caseIds.has(entry.id), `${where}.id: expected a unique non-empty string`);
    caseIds.add(entry.id);
    assert(CAUSES.includes(entry.cause), `${where}.cause: invalid cause`);
    assert(isListOf(entry.ids, isText) && entry.ids.length > 0, `${where}.ids: expected a non-empty array of ids`);
    return entry.ids.map((id) => ({
      id, title: '', error: '', stack: '', code: '', steps: [], network: [], console: [], attempts: ['fail'],
    }));
  });
  return validateBundle({ schema: 1, items });
}

const causesById = (response) => new Map(
  response.groups.flatMap((group) => group.ids.map((id) => [id, group.cause])),
);

// A case is correct only if every one of its symptoms has the key cause, "unknown" included.
export function compare(key, pooled, isolated) {
  const bundle = stubBundle(key);
  const before = causesById(validateResponse(bundle, pooled));
  const after = causesById(validateResponse(bundle, isolated));
  const result = { changed: [], pooledOnly: [], isolatedOnly: [] };
  for (const entry of key.cases) {
    const pooledRight = entry.ids.every((id) => before.get(id) === entry.cause);
    const isolatedRight = entry.ids.every((id) => after.get(id) === entry.cause);
    if (entry.ids.some((id) => before.get(id) !== after.get(id))) result.changed.push(entry.id);
    if (pooledRight && !isolatedRight) result.pooledOnly.push(entry.id);
    if (!pooledRight && isolatedRight) result.isolatedOnly.push(entry.id);
  }
  return result;
}
