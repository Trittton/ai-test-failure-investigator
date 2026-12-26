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
const original = new Set(['chromium-runner','eslint-import','flask-types','bun-diagnostic',
  'got-redirect-reuse','typescript-eslint-expression','typescript-eslint-realpath']);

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
  cases.push({record,input,agent,direct,note:notes[incident],cohort:original.has(incident)?'original':'new'});
}
for(const mode of ['agent','direct']){
  const totals={correct:0,wrong:0,unknown:0,quoted:0,requests:0,ms:0};
  for(const c of cases){
    const run=c[mode], cause=run.response.groups[0].cause;
    totals[cause===c.record.cause?'correct':cause==='unknown'?'unknown':'wrong']++;
    totals.ms+=run.ms;
    totals.quoted+=Number(run.quoted);
    totals.requests+=run.steps.length;
  }
  console.log(mode,JSON.stringify(totals));
}
const script = 'window.CI = '+JSON.stringify({cases}).replaceAll('<','\\u003c').replaceAll('>','\\u003e')+';\n';
if(process.argv.includes('--build'))writeFileSync(new URL('../docs/ci-data.js',import.meta.url),script);
else assert(read('docs/ci-data.js')===script,'CI comparison changed. Run npm run replay');
