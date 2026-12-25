// No model calls. Bind each response to the exact prompt and independently grade it.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {read,digest,grade} from '../challenge/protocol.mjs';
import {improvedRules} from '../challenge/rules.mjs';
import {validateResponse,prompt} from '../core/investigate.mjs';
import {singles} from './inputs.mjs';
import {partition,combine,compare} from './isolate.mjs';

const load=path=>JSON.parse(read('records/'+path+'.json'));
const corpus=load('field/corpus'), log=load('field/run');
const inputs=singles(corpus);
assert.equal(corpus.schema,1);
assert.equal(corpus.cases.length,12);
assert.equal(new Set(corpus.cases.map(c=>c.package)).size,7);
assert.equal(new Set(corpus.cases.map(c=>c.issue)).size,12);
assert.equal(log.field.length,inputs.length);
assert.equal(log.turns,1);
assert.equal(log.tools,false);
const verify=(row,bundle)=>{
  assert.equal(row.promptHash,digest(prompt(bundle)));
  assert.match(row.model,/sonnet/);
  assert(row.ms>0);
  return validateResponse(bundle,row.response);
};
const answers=new Map();
for(const [i,b] of inputs.entries()){
  assert.equal(b.items.length,1);
  const item=b.items[0];
  const {groups:[g]}=verify(log.field[i],b);
  assert.deepEqual(g.ids,[item.id]);
  assert.deepEqual(item.attempts,['fail','fail','fail']);
  answers.set(item.id,{...g,rule:improvedRules(b).groups[0].cause});
}
assert.equal(answers.size,inputs.length);
const seen=new Set();
function checkSymptom(check) {
  assert(!seen.has(check.id));
  seen.add(check.id);
  assert.equal(digest(check.code+'\0'+check.title).slice(0,12),check.id);
  assert.equal(check.after.length,3);
  assert.deepEqual(check.after,Array(3).fill(check.after[0]));
}
const cases=corpus.cases.map(c=>{
  assert.match(c.issue,/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(pull|issues|releases\/tag)\/[\w.-]+$/);
  assert.notEqual(c.before,c.after);
  assert.equal(c.checks.length,2);
  for(const entry of c.checks){
    checkSymptom(entry);
    assert.deepEqual(entry.before,Array(3).fill(entry.before[0]));
    assert.notEqual(entry.before[0],entry.expected);
    assert.equal(entry.after[0],entry.expected);
  }
  checkSymptom(c.control);
  assert.equal(c.control.after[0],c.control.correct);
  assert.notEqual(c.control.expected,c.control.correct);
  return {...c,realAnswer:answers.get(c.checks[0].id),controlAnswer:answers.get(c.control.id)};
});

const evidence=load('challenge/evidence'), key=load('challenge/key'), batches=load('challenge/batches');
const parts=partition(evidence,batches);
const original=load('challenge/run').modes;
const reference=['full1','full2','full3'].map(m=>original[m].measurements.sonnet);
assert.equal(log.iso.length,parts.length*3);
assert.equal(log.system,reference[0].system);
assert([...log.iso,...log.field].every(r=>r.model===reference[0].model));
const pooled=reference.map(r=>grade(evidence,key,r.response));
const isolated=reference.map((_,n)=>{
  const responses=parts.map((p,i)=>verify(log.iso[n*parts.length+i],p));
  return combine(evidence,batches,responses);
});
const categories=(answer,c)=>[...new Set(c.ids.map(id=>answer.groups.find(g=>g.ids.includes(id)).cause))].join(' / ');
const rows=key.cases.map(c=>({
  id:c.id, summary:c.summary, expected:c.cause,
  pooled:categories(reference[0].response,c), isolated:categories(isolated[0],c),
  pooledRepeats:reference.map(r=>categories(r.response,c)),
  isolatedRepeats:isolated.map(r=>categories(r,c)),
}));
const repeats=isolated.map(r=>grade(evidence,key,r));
const isolation={pooled,isolated:repeats[0],repeats,rows};
const changes=compare(key,reference[0].response,isolated[0]);
assert.deepEqual(rows.filter(r=>r.pooled!==r.isolated).map(r=>r.id),changes.changed);
for(const kind of ['realAnswer','controlAnswer']){
  const count=field=>Object.fromEntries(['product','test','unknown','infrastructure'].map(label=>[label,cases.filter(c=>c[kind][field]===label).length]));
  console.log(kind,'Sonnet',count('cause'),'rules',count('rule'));
}
console.log('Known categories, full batch / separate sessions:', pooled.map(r=>r.correct), repeats.map(r=>r.correct));
console.log('Ambiguous cases, separate sessions:',repeats.map(r=>r.abstained),'pair F1:',repeats.map(r=>r.pairF1));
const data='window.FIELD = '+JSON.stringify({cases,isolation}).replaceAll('<','\\u003c').replaceAll('>','\\u003e')+';\n';
if(process.argv.includes('--build')) writeFileSync(new URL('../docs/field-data.js',import.meta.url),data);
assert.equal(read('docs/field-data.js')===data,true,'Run node field/verify.mjs --build after reviewing the recordings.');
