// Re-run one of the published inputs. No incident keys or later jobs are loaded.
import { read } from '../challenge/protocol.mjs';
import { createAsk } from '../trace/live.mjs';
import { investigateCI, diagnoseCI } from './agent.mjs';

const [id,mode,...extra] = process.argv.slice(2);
const inputs=JSON.parse(read('records/ci/inputs.json'));
const input=inputs.find(r=>r.id===id);
if(!input || extra.length || !['agent','direct'].includes(mode)) {
  console.error('Usage: node ci/live.mjs <id from records/ci/inputs.json> agent|direct');
  process.exitCode=2;
} else {
  try {
    const method=mode==='agent'?investigateCI:diagnoseCI;
    const run=await method(input,createAsk());
    console.log(JSON.stringify(run,null,2));
  } catch {
    console.error('Investigation failed. Check the endpoint, model settings and response format.');
    process.exitCode=1;
  }
}
