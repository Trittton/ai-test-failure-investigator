// Print a single diagnosis input. This command never contacts a provider.
import { read } from '../challenge/protocol.mjs';
import { singles } from './inputs.mjs';
import { partition } from './isolate.mjs';
import { prompt } from '../core/investigate.mjs';

const [name,n,format='json']=process.argv.slice(2);
const load=file=>JSON.parse(read('records/'+file+'.json'));
const samples=name==='field' ? singles(load('field/corpus')) :
  name==='booking' ? partition(load('challenge/evidence'),load('challenge/batches')) : [];
if(!/^[1-9][0-9]*$/.test(n) || !samples[Number(n)-1] || !['json','prompt'].includes(format)) {
  console.error('Usage: node field/export.mjs field|booking <1-based sample number> [json|prompt]');
  process.exitCode=2;
} else {
  const bundle=samples[Number(n)-1];
  process.stdout.write(format==='prompt'?prompt(bundle):JSON.stringify(bundle,null,2));
}
