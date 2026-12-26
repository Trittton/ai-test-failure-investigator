import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {read} from '../challenge/protocol.mjs';

const exec=promisify(execFile);
const [item]=JSON.parse(read('records/ci/inputs.json'));
for(const mode of ['agent','direct']) test('CI live CLI, '+mode,async t=>{
  const requests=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    const {messages}=JSON.parse(body);
    requests.push(messages[0].content);
    const reply=mode==='agent'&&requests.length===1
      ? {calls:[{id:item.id,tool:'diagnostic',reason:'Inspect the diagnostic.'}]}
      : {groups:[{ids:[item.id],cause:'unknown',hypothesis:'Need more evidence.',evidence:[item.diagnostic[0]],nextCheck:'Check versions.'}]};
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
  });
  server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const env={...process.env,INVESTIGATOR_API_KEY:'',INVESTIGATOR_MODEL:'stub',INVESTIGATOR_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1'};
  const {stdout}=await exec(process.execPath,['ci/live.mjs',item.id,mode],{env});
  assert.equal(JSON.parse(stdout).steps.length,mode==='agent'?1:0);
  assert.equal(requests.length,mode==='agent'?2:1);
  assert.equal(requests[0].includes(JSON.stringify(item.diagnostic)),mode==='direct');
  assert(requests.at(-1).includes(JSON.stringify(item.diagnostic)));
  assert.equal(requests.at(-1).includes(JSON.stringify(item.environment)),mode==='direct');
});
