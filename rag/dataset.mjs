import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRecords } from '../incidents/check.mjs';
import { audit } from '../ci/audit.mjs';
import { retrieve, contextFor } from './retrieve.mjs';

export const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const inputs = read('records/ci/inputs.json');
const links = read('records/ci/links.json');
const resolved = read('records/rag/resolved.json');
export const cases = read('incidents/records.json').map(record => ({
  record, resolvedAt: resolved[record.id],
  input: inputs.find(i => i.id === links.find(l => l.incident === record.id).id),
})).concat(read('records/rag/extra.json')).sort((a,b) => a.record.failed.at.localeCompare(b.record.failed.at));

const records = cases.map(c => c.record);
assert.deepEqual(validateRecords(records), []);
audit(cases.map(c => c.input), cases.map(c => ({id:c.input.id,incident:c.record.id})), records);
export const history = cases.map(({record,input,resolvedAt}) => {
  assert(Date.parse(resolvedAt) >= Date.parse(record.passed.at), record.id);
  return {repo:record.repo, resolvedAt, input, fix:record.fix};
});
export function match({record,input}) {
  const hits = retrieve({repo:record.repo,failedAt:record.failed.at,input},history);
  return {hits, context:contextFor(hits,history)};
}
