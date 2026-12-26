import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFormatRetry } from '../trace/format.mjs';

test('a format retry receives no attachments and preserves strings',async()=>{
  const answers = ['{"ids":["abc"]]}','{"ids":["abc"]}'];
  const ask = withFormatRetry(async (_,images)=>{
    if (answers.length === 1) assert.deepEqual(images,[]);
    return answers.shift();
  });
  assert.deepEqual(await ask('text',[{id:'abc'}]),{ids:['abc']});
});
test('recovery cannot change a prediction or request more attempts',async()=>{
  const answers = ['{"cause":"test"}}','{"cause":"product"}','invalid'];
  const ask = withFormatRetry(async()=>answers.shift());
  await assert.rejects(ask('first',[]),/changed a value/);
  await assert.rejects(ask('second',[]),SyntaxError);
  assert.equal(answers.length,0);
});
