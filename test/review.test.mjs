import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateResponse, prompt, rules } from '../core/investigate.mjs';
import { score } from '../core/score.mjs';

const item = id => ({ id, title:'Checkout', error:'HTTP 503', stack:'', code:'',
  network:['GET /order 503'], console:[], steps:['read order'], attempts:['fail','pass','fail'] });
const bundle = { schema:1, items:['a','b','c','d'].map(item) };
const key = { cases:[
  { id:'one',cause:'infrastructure',summary:'unavailable upstream',ids:['a','b'] },
  { id:'two',cause:'product',summary:'wrong status in application',ids:['c'] },
  { id:'three',cause:'test',summary:'stale mock',ids:['d'] },
] };
const group = (ids,cause) => ({ ids, cause, hypothesis:'Temporary failure', evidence:['HTTP 503'], nextCheck:'Check service health' });

test('independent labels cannot be submitted with the evidence', () => {
  for (const extra of [{ key }, { scenario:'one' }, { cause:'test' }]) {
    const contaminated = {schema:1,items:[{...item('z'),...extra}]};
    for (const fn of [prompt, rules]) assert.throws(()=>fn(contaminated));
  }
});

test('one wrong label among two symptoms loses the whole diagnosis', () => {
  const response = { groups: [group(['a'],'infrastructure'), group(['b','c'],'product'), group(['d'],'unknown')] };
  const s = score(bundle,key,response);
  assert.equal(s.correct,1);
  assert.equal(s.total,3);
  assert.deepEqual([s.tp,s.fp,s.fn,s.pairF1],[0,1,1,0]);
});
test('a predicted merge can have perfect pair recall and poor precision', () => {
  const response = { groups: [group(['a','b','c','d'],'infrastructure')] };
  const s = score(bundle,key,response);
  assert.equal(s.pairRecall,1);
  assert.equal(s.pairPrecision,1/6);
  assert.equal(s.correct,1);
  assert(Math.abs(s.pairF1-2/7)<1e-10);
  assert.throws(()=>validateResponse(bundle,{groups:[...response.groups,group(['a'],'test')]}));
});
