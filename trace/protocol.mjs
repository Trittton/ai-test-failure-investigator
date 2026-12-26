import { inputs } from '../vision/inputs.mjs';
import { read,digest } from '../challenge/protocol.mjs';
import { screenshots } from '../vision/attach.mjs';
import { fileURLToPath } from 'node:url';

export const system = 'You are a QA investigator. Use only the evidence provided. Use only the recorded investigation tools described in the user message, through JSON requests. Return a single valid JSON object without Markdown or commentary.';
export function message(text, images) {
  const content = [{type:'text',text}];
  for (const {id,base64} of images) {
    content.push({type:'text',text:'Screenshot for '+id},{type:'image',source:{type:'base64',media_type:'image/png',data:base64}});
  }
  return {hash:digest(JSON.stringify({system,content})), content};
}

// Reuse the exact v1.3 text inputs, even the shared id for each matched pair.
export async function* episodes(set) {
  const signals = JSON.parse(read('records/trace/'+set+'-signals.json'));
  const dir = fileURLToPath(new URL('../docs/frames/'+set,import.meta.url));
  for await (const {original,request} of inputs(set,'text')) {
    const traces = {};
    const frames = await screenshots(original,dir);
    frames.forEach(({id,base64},i) => {
      traces[request.items[i].id] = {...signals[id],screen:base64};
    });
    yield {request,traces,ids:original.items.map(item=>item.id)};
  }
}
