// Predeclared v1.1 measurements. Never import the lab or pass a case key to a predictor.
import { validateBundle, validateResponse, prompt, rules, CAUSES } from '../core/investigate.mjs';
import { improvedRules } from './rules.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const digest = text => createHash('sha256').update(text).digest('hex');
export const presets = {
  challenge: ['full1', 'full2', 'full3', 'noCode', 'noNetwork', 'noLogs'],
  upstream: ['full1'],
};
export function mask(bundle, mode) {
  assert(Object.values(presets).flat().includes(mode));
  validateBundle(bundle);
  return { schema: 1, items: bundle.items.map(row => {
    if (mode === 'noCode') return {...row, code:'', steps:[]};
    if (mode === 'noNetwork') return {...row, network:[]};
    if (mode === 'noLogs') return {...row, stack:'', console:[]};
    return {...row};
  }) };
}
export function fingerprint(name) {
  assert(Object.hasOwn(presets, name));
  const parts=['core/investigate.mjs','challenge/rules.mjs','challenge/protocol.mjs',
    ...['evidence','key','checks'].map(file=>'records/'+name+'/'+file+'.json')];
  if(name==='challenge') parts.push('records/challenge/batches.json');
  return Object.fromEntries(parts.map(path=>[path,digest(read(path))]));
}
export function grade(bundle,key,response) {
  validateResponse(bundle,response);
  const known = new Set(bundle.items.map(i=>i.id));
  const actual = new Map(), guessed = new Map(), seen = new Set();
  for(const entry of key.cases) {
    assert(entry.id && !seen.has(entry.id) && entry.ids.length && entry.summary && CAUSES.includes(entry.cause));
    seen.add(entry.id);
    for(const id of entry.ids) {
      assert(known.has(id) && !actual.has(id));
      actual.set(id,entry);
    }
  }
  assert.equal(actual.size,known.size);
  for(const g of response.groups) for(const id of g.ids) guessed.set(id,g);
  const totals = { correct:0, labeled:0, abstained:0, ambiguous:0, missedKnown:0 };
  for (const entry of key.cases) {
    const right = entry.ids.every(id=>guessed.get(id).cause===entry.cause);
    if(entry.cause==='unknown') {
      totals.ambiguous++;
      if(right) totals.abstained++;
    } else {
      totals.labeled++;
      if(right) totals.correct++;
      if(entry.ids.some(id=>guessed.get(id).cause==='unknown')) totals.missedKnown++;
    }
  }
  let tp=0,fp=0,fn=0;
  const ids = [...known];
  for(let i=0;i<ids.length;i++) for(let j=0;j<i;j++) {
    const same = actual.get(ids[i])===actual.get(ids[j]);
    const joined = guessed.get(ids[i])===guessed.get(ids[j]);
    if(same && joined) tp++;
    else if(same) fn++;
    else if(joined) fp++;
  }
  return {...totals,tp,fp,fn,pairF1:2*tp+fp+fn ? 2*tp/(2*tp+fp+fn) : null};
}
export function inputs(name) {
  const load = file => JSON.parse(read('records/'+name+'/'+file+'.json'));
  const bundle=validateBundle(load('evidence')), key=load('key');
  const variants = presets[name].map(mode=>{
    const data=mask(bundle,mode);
    return {mode,data,text:prompt(data)};
  });
  return {bundle,key,variants};
}
export const baselines = { original:rules, revised:improvedRules };
