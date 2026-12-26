// Optional constrained decoding for the small CPU model in the example workflow.
// The model still selects the evidence, classification, grouping and next check.
// One round of tool requests followed by a final answer keeps inference bounded.
import { CAUSES, prompt, validateResponse } from '../core/investigate.mjs';
import { createAsk } from '../trace/live.mjs';
import { TOOLS, investigateReport } from './agent.mjs';

const record = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const list = (items,maxItems) => ({type:'array',items,minItems:1,maxItems});
const string = maxLength => ({type:'string',minLength:1,maxLength});
const format = (name,schema) => ({type:'json_schema',json_schema:{name,strict:true,schema}});

export async function constrained(bundle, mode, env, timeoutMs) {
  const ids = bundle.items.map(i => i.id);
  const id = {type:'string',enum:ids};
  const request = format('inspect',record({calls:list(record({
    id, tool:{type:'string',enum:TOOLS}, reason:string(110),
  }),Math.min(6,ids.length))}));
  const diagnosis = format('diagnose',record({groups:list(record({
    ids:list(id,ids.length), cause:{type:'string',enum:CAUSES},
    hypothesis:string(220), evidence:list(string(160),3), nextCheck:string(160),
  }),ids.length)}));
  const answer = createAsk({env,timeoutMs,responseFormat:diagnosis});
  if (mode === 'model') {
    return {response:validateResponse(bundle, await answer(prompt(bundle))),steps:[]};
  }
  const inspect = createAsk({env,timeoutMs,responseFormat:request});
  let first = true;
  return investigateReport(bundle, async (text) => {
    if (first) {
      first = false;
      return inspect(text + '\nOnly one investigation round is available. Choose the most informative tool for each item. Prefer error for assertion failures.');
    }
    return answer(text + '\nThe inspection round is over. Reply now with the final groups. Quote exact observed values in evidence. Distinguish application behaviour from test expectations using any independent observations. If the observations cannot separate them, choose unknown.');
  });
}
