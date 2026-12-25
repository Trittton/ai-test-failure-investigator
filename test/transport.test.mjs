import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { readJSON } from '../tools/records.mjs';
import { prompt } from '../core/investigate.mjs';

// Exercise the real CLI and provider adapter without using paid credits.
test('live CLI sends just the evidence prompt and accepts the recorded response', async t => {
  const expected = readJSON('records/dev/run.json').llm.response;
  const evidence = readJSON('records/dev/evidence.json');
  let payload;
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body+=chunk;
    payload = JSON.parse(body);
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(expected)}}]}));
  });
  server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const env = {
    ...process.env,
    INVESTIGATOR_MODEL:'test-replay',
    INVESTIGATOR_API_KEY:'',
    INVESTIGATOR_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1'
  };
  const { stdout } = await promisify(execFile)(process.execPath,['tools/diagnose.mjs','records/dev/evidence.json','live'],{env});
  assert.deepEqual(payload.messages,[{role:'user', content:prompt(evidence)}]);
  assert.deepEqual(JSON.parse(stdout),expected);
});
