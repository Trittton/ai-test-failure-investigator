import { fileURLToPath } from 'node:url';
import { digest, read } from '../challenge/protocol.mjs';
import { prompt } from '../core/investigate.mjs';
import { visualText, screenshots } from './attach.mjs';

export const system = 'You are a QA investigator. Use only the evidence provided. No tools. Return a single valid JSON object without Markdown or commentary.';
export const data = (set, file) => JSON.parse(read('records/vision/' + set + '/' + file + '.json'));

// Isolate paired cases and remove even the opaque id as a distinguishing feature.
// A byte-identical text request is recorded once and used for both observations.
export async function* inputs(set, method) {
  const bundle = data(set, 'evidence');
  const batches = set === 'pairs' ? bundle.items.map(item => ({schema:1,items:[item]})) : [bundle];
  const dir = fileURLToPath(new URL('../docs/frames/' + set, import.meta.url));
  for (const original of batches) {
    const request = structuredClone(original);
    if (set === 'pairs') {
      const [{id, ...signals}] = request.items;
      request.items[0].id = digest(JSON.stringify(signals)).slice(0,10);
    }
    const visual = method === 'vision';
    const content = [{type:'text', text: visual ? visualText(request) : prompt(request)}];
    if (visual) {
      const images = await screenshots(original, dir);
      images.forEach(({base64}, i) => {
        content.push({type:'text',text:'Screenshot for ' + request.items[i].id});
        content.push({type:'image',source:{type:'base64',media_type:'image/png',data:base64}});
      });
    }
    const hash = digest(JSON.stringify({system,content}));
    yield {request,original,hash,content};
  }
}
