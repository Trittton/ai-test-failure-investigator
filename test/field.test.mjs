import test from 'node:test';
import assert from 'node:assert/strict';
import {singles} from '../field/inputs.mjs';
import {read} from '../challenge/protocol.mjs';
import {improvedRules} from '../challenge/rules.mjs';
const load=p=>JSON.parse(read('records/'+p+'.json'));
const corpus=load('field/corpus'), log=load('field/run');
const samples=singles(corpus);

test('one observation per input with no version, solution or neighbouring example',()=>{
  const changed=structuredClone(corpus);
  for(const c of changed.cases){
    c.before='old'; c.after='new'; c.issue='src'; c.summary='answer';
    c.checks[0].after=[42]; c.checks[1].code='hidden'; c.control.reason='hidden'; c.control.correct=42;
  }
  assert.deepEqual(singles(changed),samples);
  assert.equal(samples.length,24);
  for(const b of samples){
    assert.equal(b.items.length,1);
    const item=b.items[0];
    const c=corpus.cases.find(c=>[c.control.id,c.checks[0].id].includes(item.id));
    const q=c.control.id===item.id?c.control:c.checks[0];
    assert.equal(item.code,q.code);
    assert.equal(item.error,'expected '+JSON.stringify(q.expected)+', received '+JSON.stringify((q.before??q.after)[0]));
    assert(!JSON.stringify(item).includes(c.issue));
  }
});
test('recount both arms independently of the demo and check how often both diagnoses match',()=>{
  const predicted=new Map(log.field.map(r=>[r.response.groups[0].ids[0],r.response.groups[0].cause]));
  const labels=corpus.cases.map(c=>[predicted.get(c.checks[0].id),predicted.get(c.control.id)]);
  assert.equal(labels.filter(([a])=>a==='product').length,9);
  assert.equal(labels.filter(([a])=>a==='unknown').length,2);
  assert.equal(labels.filter(([,a])=>a==='test').length,11);
  assert.equal(labels.filter(([a,b])=>a==='product'&&b==='test').length,9);
  assert(samples.every(b=>improvedRules(b).groups[0].cause==='product'));
});
test('recount isolated diagnoses from the three sets of 14 answers',()=>{
  const key=load('challenge/key');
  assert.equal(log.iso.length,42);
  for(const [i,n] of [19,20,21].entries()){
    const groups=log.iso.slice(i*14,(i+1)*14).flatMap(r=>r.response.groups);
    const cause=id=>groups.find(g=>g.ids.includes(id)).cause;
    const known=key.cases.filter(c=>c.cause!=='unknown');
    const correct=known.filter(c=>c.ids.every(id=>cause(id)===c.cause));
    assert.equal(correct.length,n);
    assert.equal(known.filter(c=>c.ids.some(id=>cause(id)==='unknown')).length,24-n);
    assert(key.cases.filter(c=>c.cause==='unknown').every(c=>c.ids.every(id=>cause(id)==='unknown')));
  }
});
