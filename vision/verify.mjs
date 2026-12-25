import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { data, inputs } from './inputs.mjs';
import { validateResponse } from '../core/investigate.mjs';
import { improvedRules } from '../challenge/rules.mjs';
import { grade, read, digest } from '../challenge/protocol.mjs';

async function replay(set) {
  const bundle = data(set,'evidence'), key = data(set,'key'), checks = data(set,'checks');
  const records = data(set,'run'), used = new Set(), runs = [];
  const paired = set === 'pairs';
  assert.equal(checks.ok, true);
  assert.equal(bundle.items.length, paired ? 8 : 29);
  assert.equal(key.cases.length, paired ? 8 : 15);
  if (paired) {
    assert.equal(checks.counts.controlPasses, 24);
    assert.equal(checks.counts.failingAttempts, 24);
    assert.equal(checks.counts.externalRequests, 0);
    assert(checks.assertions.every(a => a.ok));
  } else {
    assert.equal(checks.controls.passed, 57);
    assert.deepEqual(checks.unexpected, []);
    assert.deepEqual(key, JSON.parse(read('records/eval/key.json')));
  }
  for (const method of ['rules','text','vision']) {
    const response = {groups:[]}, seen = new Set(), pairs = new Map();
    let ms = 0;
    for await (const {request,original,hash,content} of inputs(set,method)) {
      let answer;
      if (method === 'rules') {
        answer = improvedRules(request);
      } else {
        const record = records[hash];
        assert(record, 'Missing recording or input changed: ' + hash);
        assert.equal(record.method,method);
        assert.equal(record.model,'claude-sonnet-5-6');
        assert.equal(record.turns,1);
        assert(Number.isSafeInteger(record.ms) && record.ms > 0);
        if (!seen.has(hash)) ms += record.ms;
        answer = record.response;
        used.add(hash);
      }
      seen.add(hash);
      validateResponse(request,answer);
      const groups = structuredClone(answer.groups);
      if (paired) {
        const id = original.items[0].id;
        groups[0].ids = [id];
        const entry = key.cases.find(c => c.ids[0] === id);
        const members = pairs.get(entry.pair) ?? [];
        members.push({cause:entry.cause,text:content[0].text,frame:content[2] && digest(content[2].source.data)});
        pairs.set(entry.pair,members);
      }
      response.groups.push(...groups);
    }
    if (paired) {
      assert.equal(pairs.size,4);
      for (const members of pairs.values()) {
        assert.deepEqual(members.map(m=>m.cause).sort(),['product','test']);
        assert.equal(members[0].text,members[1].text);
        if (method === 'vision') assert.notEqual(members[0].frame,members[1].frame);
      }
    }
    assert.equal(seen.size,paired ? (method === 'vision' ? 8 : 4) : 1);
    const score = grade(bundle,key,response);
    runs.push({method,score,response,ms:ms || null});
    console.log(set,method,score.correct+'/'+score.labeled,'pair F1',score.pairF1 ?? 'n/a');
  }
  assert.deepEqual([...used].sort(),Object.keys(records).sort());
  return {bundle,key,runs};
}

const view = {pairs:await replay('pairs'),shop:await replay('shop'),incidents:JSON.parse(read('incidents/records.json'))};
const script = 'window.VISION = ' + JSON.stringify(view).replaceAll('<','\\u003c').replaceAll('>','\\u003e') + ';\n';
if (process.argv.includes('--build')) writeFileSync(new URL('../docs/vision-data.js',import.meta.url),script);
else assert(read('docs/vision-data.js') === script,'Stale vision demo, run npm run replay');
