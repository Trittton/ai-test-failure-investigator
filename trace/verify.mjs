import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { grade, read } from '../challenge/protocol.mjs';
import { investigate } from './agent.mjs';
import { withFormatRetry } from './format.mjs';
import { episodes, message } from './protocol.mjs';

// The vision verifier has already checked these three baseline recordings.
const baseline = JSON.parse(read('docs/vision-data.js').trim().slice('window.VISION = '.length,-1));

async function replay(set) {
  const {bundle,key,runs} = baseline[set];
  const records = JSON.parse(read('records/trace/'+set+'-runs.json'));
  const signals = JSON.parse(read('records/trace/'+set+'-signals.json'));
  assert.deepEqual(Object.keys(signals).sort(),bundle.items.map(x=>x.id).sort());
  const sessions = [], response = {groups:[]};
  let ms = 0;
  for await (const {request,traces,ids} of episodes(set)) {
    const record = records[sessions.length];
    assert.deepEqual(record.ids,ids);
    const original = id => ids[request.items.findIndex(item => item.id === id)];
    let index = 0, duration = 0, repairs = 0;
    const ask = withFormatRetry(async (text, images) => {
      const row = record.calls[index++];
      assert.equal(message(text,images).hash,row.hash,'The recorded input changed');
      assert.equal(row.model,'claude-sonnet-5-6');
      assert.equal(row.turns,1);
      assert(Number.isSafeInteger(row.ms) && row.ms>0);
      duration += row.ms;
      try { JSON.parse(row.reply); } catch { repairs++; }
      return row.reply;
    });
    const answer = await investigate(request,traces,ask);
    assert.equal(index,record.calls.length);
    assert(index>=2 && index<=4+repairs && repairs<=1);
    const steps = answer.steps.map(step => ({...step,id:original(step.id)}));
    sessions.push({ids,steps,ms:duration,repairs});
    response.groups.push(...answer.response.groups.map(g=>({...g,ids:g.ids.map(original)})));
    ms += duration;
  }
  assert.equal(sessions.length,records.length);
  const score = grade(bundle,key,response);
  const steps = sessions.flatMap(s=>s.steps);
  console.log(set,score,ms+'ms',steps.length+' requests',steps.filter(t=>t.tool==='screen').length+' images');
  return {bundle,key,episodes:sessions,runs:[...runs,{method:'agent',score,ms,response}]};
}

const view = {pairs:await replay('pairs'),shop:await replay('shop')};
const script = 'window.TRACE = ' + JSON.stringify(view).replaceAll('<','\\u003c').replaceAll('>','\\u003e') + ';\n';
if (process.argv.includes('--build')) writeFileSync(new URL('../docs/trace-data.js',import.meta.url),script);
else assert(read('docs/trace-data.js') === script,'Stale trace demo, run npm run replay');
