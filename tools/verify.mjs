// Audit the public report independently from the scorer. Never call a model here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay, serialize, readJSON } from './records.mjs';

const runs = replay();
const published = readFileSync(new URL('../docs/results.js', import.meta.url), 'utf8');
assert.equal(published.replaceAll('\r\n', '\n'), serialize(runs), 'Report drift: run npm run replay after reviewing the recordings');

const seenIds = new Set();
const seenCauses = new Set();
for (const [split, { bundle, key, models }] of Object.entries(runs)) {
  const cases = key.cases;
  const checks = readJSON('records/' + split + '/checks.json');
  assert.equal(checks.ok, true);
  assert.deepEqual(checks.unexpected, []);
  assert.equal(checks.controls.failed, 0);
  assert.equal(checks.controls.passed, checks.controls.tests * 3);
  assert.equal(checks.faults.length, cases.length);
  for (const c of cases) {
    const row = checks.faults.find(f => f.case === c.id);
    assert.equal(row.affectedTests, c.ids.length);
    assert.equal(row.attempts, checks.controls.passed);
    const failed = bundle.items.filter(i => c.ids.includes(i.id))
      .reduce((n, i) => n + i.attempts.filter(a => a === 'fail').length, 0);
    assert.equal(failed, row.failed);
    assert.equal(row.failed + row.passed, row.attempts);
  }
  assert.equal(cases.length, split === 'dev' ? 7 : 15);
  for (const [index, category] of ['product', 'test', 'infrastructure'].entries()) {
    const expected = split === 'dev' ? [5,1,1][index] : 5;
    assert.equal(cases.filter(c => c.cause === category).length, expected);
  }
  assert(cases.some(c=>c.ids.length>1), 'Missing multi-failure case');
  for (const c of cases) {
    assert(!seenCauses.has(c.summary), 'Duplicate fault summary');
    seenCauses.add(c.summary);
  }
  const input = JSON.stringify(bundle);
  assert(!/fault-\d+|\b[A-Z]:[\\/]|(?:dev|eval)-\d+\b|orchid-42|\/Users\/|\/home\/|authorization:|bearer |api[_-]?key=|\bFAULT=|\.env\b/i.test(input), 'Review raw identifiers in evidence');
  for (const item of bundle.items) {
    assert(!seenIds.has(item.id));
    seenIds.add(item.id);
    assert.equal(item.attempts.length, 3);
    assert(item.attempts.includes('fail'));
    assert(item.attempts.every(a => ['pass','fail'].includes(a)));
    assert(item.error.trim() && item.title.trim() && item.steps.length);
  }
  const ids = bundle.items.map(x => x.id);
  const owners = (list) => new Map(list.flatMap(g => g.ids.map(id => [id, g])));
  const truth = owners(cases);
  for (const model of models) {
    assert(model.ms >= 0 && Number.isFinite(model.ms));
    const pred = owners(model.response.groups);
    const correct = cases.filter(c => c.ids.every(id => pred.get(id).cause === c.cause)).length;
    let tp=0,fp=0,fn=0;
    for (const [i,a] of ids.entries()) {
      for (const b of ids.slice(i+1)) {
        const match = truth.get(a) === truth.get(b);
        const joined = pred.get(a) === pred.get(b);
        if (match && joined) tp++;
        else if (joined) fp++;
        else if (match) fn++;
      }
    }
    const s = model.score;
    assert.deepEqual([s.total,s.correct,s.tp,s.fp,s.fn],[cases.length,correct,tp,fp,fn]);
    assert(Math.abs(s.accuracy - correct/cases.length)<1e-6);
    assert(Math.abs(s.pairF1 - 2*tp/(2*tp+fp+fn))<1e-6);
  }
  const saved = readJSON('records/'+split+'/run.json');
  assert.equal(saved.llm.costUsd, null);
  console.log(split + ': verified ' + ids.length + ' test histories across ' + cases.length + ' faults, both scores and demo.');
}
