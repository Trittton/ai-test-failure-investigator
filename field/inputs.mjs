// One symptom per diagnosis. Both arms expose exactly the same fields.
import {validateBundle} from '../core/investigate.mjs';

export function singles(corpus) {
  return corpus.cases.flatMap(c => [c.checks[0],c.control].map(example => {
    const observed=example.before ?? example.after;
    return {
      id:example.id, title:c.package+' / '+example.title, code:example.code,
      error:'expected '+JSON.stringify(example.expected)+', received '+JSON.stringify(observed[0]),
      stack:'', steps:[], network:[], console:[],
      attempts:observed.map(value=>value===example.expected?'pass':'fail'),
    };
  })).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(item=>validateBundle({schema:1,items:[item]}));
}
