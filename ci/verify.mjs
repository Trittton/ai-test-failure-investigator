import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {read} from '../challenge/protocol.mjs';
import {message} from '../trace/protocol.mjs';
import {withFormatRetry} from '../trace/format.mjs';
import {investigateCI, diagnoseCI} from './agent.mjs';
import {audit,cited} from './audit.mjs';

const data = file => JSON.parse(read('records/ci/'+file+'.json'));
const inputs = data('inputs'), links = data('links'), runs = data('runs'), notes = data('notes');
const records = JSON.parse(read('incidents/records.json'));
audit(inputs,links,records);
assert.equal(runs.length, inputs.length * 2);
assert.equal(Object.keys(notes).length, inputs.length);

// The frozen baseline: seven original incidents, then the six v1.5 additions, in recorded order.
// Each row is [incident, input id, cohort]. Their cohort labels stay as generated before v1.7,
// so the data for these cases does not change. Every other incident joins the "extension" cohort.
const baseline = [
  ['chromium-runner','1af693854a','original'],
  ['eslint-import','fbdd1a4abc','original'],
  ['flask-types','fcc5e8910d','original'],
  ['bun-diagnostic','06e1431a4e','original'],
  ['got-redirect-reuse','8d291ee043','original'],
  ['typescript-eslint-expression','9c9c0b1e01','original'],
  ['typescript-eslint-realpath','3ac5bb59c5','original'],
  ['execa-shared-input','7d422e4130','new'],
  ['django-docs-lint','76d6873deb','new'],
  ['svelte-depth-argument','72ba23335f','new'],
  ['python-driver-library','14282544ed','new'],
  ['jquery-chrome-table','aee6076b0b','new'],
  ['java-driver-unzip','25a285189b','new']
];
// Recorded baseline results. New incidents must not change them.
const pinned = {
  original:{
    agent:{cases:7,correct:6,wrong:1,unknown:0,requests:11,ms:64268},
    direct:{cases:7,correct:6,wrong:1,unknown:0,requests:0,ms:32553}
  },
  new:{
    agent:{cases:6,correct:3,wrong:1,unknown:2,requests:12,ms:61492},
    direct:{cases:6,correct:3,wrong:1,unknown:2,requests:0,ms:26627}
  }
};
const cohortOf = new Map(baseline.map(([incident,,cohort])=>[incident,cohort]));

async function replay(input, mode) {
  const found = runs.filter(r=>r.id===input.id && r.mode===mode);
  assert.equal(found.length,1);
  const {calls} = found[0];
  const fn = mode==='agent' ? investigateCI : diagnoseCI;
  let index=0,ms=0;
  const run = await fn(input, withFormatRetry(async (text,images)=>{
    const call=calls[index++];
    assert.deepEqual(images,[]);
    assert.equal(call.hash,message(text,images).hash,'Recorded input changed');
    assert.equal(call.model,'claude-sonnet-5-6');
    assert.equal(call.turns,1);
    assert(Number.isSafeInteger(call.ms) && call.ms>0);
    ms+=call.ms;
    return call.reply;
  }));
  assert.equal(index,calls.length);
  assert.equal(index,run.steps.length+1,'This recording should have no format retries');
  return {...run,ms,quoted:cited(input,run,mode)};
}

const cases=[];
for (const input of inputs) {
  const agent = await replay(input,'agent');
  const direct = await replay(input,'direct');
  const incident = links.find(l=>l.id===input.id).incident;
  const record = records.find(r=>r.id===incident);
  assert(notes[incident]?.trim());
  cases.push({record,input,agent,direct,note:notes[incident],cohort:cohortOf.get(incident)??'extension'});
}
assert.deepEqual(cases.slice(0,baseline.length).map(c=>[c.record.id,c.input.id,c.cohort]),baseline,
  'The baseline incidents must stay first, in their recorded order. Append new incidents after them');

function tally(members,mode){
  const totals={cases:members.length,correct:0,wrong:0,unknown:0,quoted:0,requests:0,ms:0};
  for(const c of members){
    const run=c[mode], cause=run.response.groups[0].cause;
    totals[cause===c.record.cause?'correct':cause==='unknown'?'unknown':'wrong']++;
    totals.ms+=run.ms;
    totals.quoted+=Number(run.quoted);
    totals.requests+=run.steps.length;
  }
  return totals;
}
for(const mode of ['agent','direct']){
  console.log(mode,JSON.stringify(tally(cases,mode)));
  for(const cohort of ['original','new','extension']){
    const members=cases.filter(c=>c.cohort===cohort);
    if(!members.length)continue;
    const totals=tally(members,mode);
    console.log('  '+cohort,JSON.stringify(totals));
    if(pinned[cohort]){
      const {quoted,...comparable}=totals;
      assert.deepEqual(comparable,pinned[cohort][mode],'Baseline result changed: '+cohort+' '+mode);
    }
  }
}
const script = 'window.CI = '+JSON.stringify({cases}).replaceAll('<','\\u003c').replaceAll('>','\\u003e')+';\n';
if(process.argv.includes('--build'))writeFileSync(new URL('../docs/ci-data.js',import.meta.url),script);
else assert(read('docs/ci-data.js')===script,'CI comparison changed. Run npm run replay');
