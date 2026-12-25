// Recompute both rule sets and all model scores. Never invoke a model.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { read, inputs, presets, baselines, grade, fingerprint, digest } from './protocol.mjs';

const load = path => JSON.parse(read('records/' + path + '.json'));
function checkLab(bundle,key) {
  const checks=load('challenge/checks'), batches=load('challenge/batches');
  assert.equal(checks.ok,true);
  assert.deepEqual(checks.unexpected,[]);
  assert.equal(checks.controls.passed,checks.controls.tests*3);
  assert.equal(checks.controls.failed,0);
  assert.equal(checks.solo.length,28);
  assert.equal(checks.batches.length,14);
  assert.equal(batches.length,14);
  assert.equal(key.cases.length,28);
  assert.deepEqual(batches.flat().sort(),bundle.items.map(i=>i.id).sort());
  assert.equal(key.cases.filter(c=>c.cause==='unknown').length,4);
  for(const kind of ['product','test','infrastructure'])
    assert.equal(key.cases.filter(c=>c.cause===kind).length,8);
  const owners=new Map(key.cases.flatMap(c=>c.ids.map(id=>[id,c])));
  for(const ids of batches) {
    const cases=new Set(ids.map(id=>owners.get(id)));
    assert.equal(cases.size,2);
    assert.deepEqual([...cases].flatMap(c=>c.ids).sort(),[...ids].sort());
  }
  const soloByName=new Map(checks.solo.map(c=>[c.fault,c]));
  assert.deepEqual(checks.batches.flatMap(b=>b.faults).sort(),[...soloByName.keys()].sort());
  for(const batch of checks.batches) {
    const isolated=batch.faults.flatMap(f=>Object.entries(soloByName.get(f).failing));
    assert.equal(new Set(isolated.map(([k])=>k)).size,isolated.length);
    assert.deepEqual(batch.failing,Object.fromEntries(isolated.map(([k,s])=>[k,s.length===1?s.repeat(3):s])));
    assert.equal(batch.attempts,3*checks.controls.tests);
    assert.equal(batch.passed+batch.failed,batch.attempts);
  }
  const patterns=bundle.items.map(i=>i.attempts.map(a=>a==='fail'?'F':'P').join('')).sort();
  assert.deepEqual(patterns,checks.batches.flatMap(b=>Object.values(b.failing)).sort());
}
function checkUpstream(bundle,key) {
  const checks=load('upstream/checks');
  assert.equal(checks.cases.length,2);
  assert.equal(key.cases.length,2);
  assert.equal(bundle.items.length,4);
  for(const c of checks.cases) {
    assert.equal(c.examples.length,2);
    assert.notEqual(c.before,c.after);
    for(const e of c.examples) {
      const row=bundle.items.find(i=>i.id===e.id);
      assert.equal(row.code,e.code);
      assert.equal(row.error,'expected '+JSON.stringify(e.expected)+', received '+JSON.stringify(e.before[0]));
      assert.equal(e.before.length,3);
      assert.equal(e.after.length,3);
      assert(e.before.every(v=>v!==e.expected) && e.after.every(v=>v===e.expected));
    }
  }
}

const report={};
for(const name of Object.keys(presets)) {
  const {bundle,key,variants}=inputs(name), saved=load(name+'/run');
  assert.deepEqual(saved.frozen,fingerprint(name));
  assert.deepEqual(Object.keys(saved.modes),presets[name]);
  if(name==='challenge') checkLab(bundle,key);
  else checkUpstream(bundle,key);
  assert(!/\b[A-Z]:[\\/]|\/Users\/|\/home\/|authorization:|bearer |api[_-]?key=|\bFAULT=|\.env\b/i.test(JSON.stringify(bundle)));
  const runs=[];
  for(const {mode,text,data} of variants) {
    const {promptHash,measurements}=saved.modes[mode];
    assert.equal(digest(text),promptHash);
    assert.deepEqual(Object.keys(measurements),['original','revised','sonnet']);
    for(const [method,record] of Object.entries(measurements)) {
      const {response,ms,score}=record;
      assert(Number.isFinite(ms)&&ms>=0);
      if(method==='sonnet') {
        assert.match(record.model,/sonnet/);
        assert.equal(record.turns,1);
      } else {
        assert.deepEqual(baselines[method](data),response);
        if(['full2','full3'].includes(mode)) continue;
      }
      assert.deepEqual(grade(data,key,response),score);
      runs.push({mode,method,response,ms,score});
    }
  }
  report[name]={bundle,key,runs};
  console.log(name, key.cases.length,'cases,',runs.length,'results verified');
}
const data='window.CHALLENGE = '+JSON.stringify(report).replaceAll('<','\\u003c').replaceAll('>','\\u003e')+';\n';
if(process.argv.includes('--build')) writeFileSync(new URL('../docs/challenge-data.js', import.meta.url),data);
assert(read('docs/challenge-data.js')===data,'Challenge replay has drifted');
