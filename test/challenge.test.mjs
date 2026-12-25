import test from 'node:test';
import assert from 'node:assert/strict';
import { read, inputs, presets, mask, grade } from '../challenge/protocol.mjs';

test('ablations hide the intended fields and never modify the original inputs',()=>{
  const {bundle}=inputs('challenge');
  const snapshot=structuredClone(bundle);
  for(const [mode,fields] of Object.entries({noCode:['code','steps'],noNetwork:['network'],noLogs:['console','stack']})){
    const masked=mask(bundle,mode);
    masked.items.forEach((row,i)=>{
      for(const field of Object.keys(row)){
        if(fields.includes(field)) assert.equal(row[field].length,0);
        else assert.deepEqual(row[field],snapshot.items[i][field]);
      }
    });
  }
  assert.deepEqual(bundle,snapshot);
  assert.throws(()=>mask(bundle,'typo'));
});
test('unknown gets credit only on the designated ambiguous cases',()=>{
  const {bundle,key}=inputs('challenge');
  const response={groups:key.cases.map(c=>({ids:c.ids,cause:'unknown',hypothesis:'?',nextCheck:'?',evidence:['?']}))};
  const score=grade(bundle,key,response);
  assert.equal(score.correct,0);
  assert.equal(score.missedKnown,24);
  assert.equal(score.abstained,4);
  assert.equal(score.pairF1,1);
  assert.throws(()=>grade(bundle,{cases:key.cases.slice(1)},response));
  assert.throws(()=>grade(bundle,key,{groups:response.groups.slice(1)}));
});

// Independent count by cluster intersections, without traversing pairs.
const pairs=n=>n*(n-1)/2;
const count=groups=>groups.reduce((n,g)=>n+pairs(g.ids.length),0);
for(const name of Object.keys(presets)) test(name+' scores agree with the group sizes and reference classes',()=>{
  const {key}=inputs(name);
  const records=JSON.parse(read('records/'+name+'/run.json'));
  for(const {measurements} of Object.values(records.modes)) for(const {response,score:s} of Object.values(measurements)){
    const {groups}=response;
    const shared=key.cases.reduce((sum,c)=>sum+groups.reduce((n,g)=>n+pairs(g.ids.filter(id=>c.ids.includes(id)).length),0),0);
    assert.deepEqual([s.tp,s.fp,s.fn],[shared,count(groups)-shared,count(key.cases)-shared]);
    const matched=key.cases.filter(c=>groups.filter(g=>g.ids.some(id=>c.ids.includes(id))).every(g=>g.cause===c.cause));
    assert.equal(s.correct,matched.filter(c=>c.cause!=='unknown').length);
    assert.equal(s.abstained,matched.filter(c=>c.cause==='unknown').length);
  }
});
