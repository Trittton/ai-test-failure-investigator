// Reconstruct prompts and replay the recorded responses. No API calls.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { cases, match, read } from './dataset.mjs';
import { runRag } from './protocol.mjs';
import { message } from '../trace/protocol.mjs';
import { cited } from '../ci/audit.mjs';

const models = [
  {key:'haiku', name:'Claude Haiku 5.5', id:'claude-haiku-5-5'},
  {key:'sonnet', name:'Claude Sonnet 5.6', id:'claude-sonnet-5-6'},
];
const captures = read('records/rag/runs.json');
const remaining = new Set(captures);
async function replay(input, model, method, context) {
  const capture = captures.find(r => r.id === input.id && r.model === model.key && r.method === method);
  assert(remaining.delete(capture), [input.id, model.key, method].join(' '));
  assert.equal(capture.modelId, model.id);
  assert.equal(capture.turns, 1);
  assert(Number.isSafeInteger(capture.ms) && capture.ms > 0);
  const run = await runRag(input, context, (text, images) => {
    assert.equal(message(text, images).hash, capture.hash, 'Prompt changed for ' + input.id);
    return JSON.parse(capture.reply);
  });
  assert(cited(input,run,'direct'), 'Missing current log citation for ' + input.id);
  const {ids, ...answer} = run.response.groups[0];
  return {...answer, cited:true, ms:capture.ms, reused:false};
}

const data = {models, cases:[]};
for (const c of cases) {
  const {input, record} = c;
  const {id, repo, summary, failed, cause, fix, source} = record;
  const {hits, context} = match(c);
  assert.deepEqual(hits.map(h => h.id), context.map(item => item.id));
  const history = hits.map(({id, score, terms}, i) => {
    const earlier = cases.find(o => o.input.id === id);
    assert.notEqual(earlier.record.repo.toLowerCase(),repo.toLowerCase());
    assert(Date.parse(earlier.resolvedAt) < Date.parse(failed.at));
    const {repo:project,summary,source} = earlier.record;
    return {...context[i], id:earlier.record.id, repo:project, summary, source, resolvedAt:earlier.resolvedAt, score, terms};
  });
  const answers = {};
  for (const model of models) {
    const plain = await replay(input, model, 'plain', []);
    const rag = hits.length ? await replay(input, model, 'rag', context) : {...plain, reused:true, ms:0};
    const repeat = hits.length ? await replay(input, model, 'repeat', []) : null;
    answers[model.key] = {plain, rag, repeat};
  }
  const jobUrl = 'https://github.com/' + repo + '/actions/runs/' + failed.run + '/job/' + failed.job;
  data.cases.push({id,repo,summary,failedAt:failed.at,step:input.step,diagnostic:input.diagnostic,
    context:input.context,environment:input.environment,source,jobUrl,cause,fix,history,answers});
}
assert.equal(remaining.size,0,'Unexpected or duplicate recordings');
const matched = data.cases.filter(c => c.history.length);
console.log(cases.length,'cases,',matched.length,'with history,',captures.length,'recordings');
for (const {key} of models) {
  for (const method of ['plain','rag']) {
    const correct = c => c.answers[key][method].cause === c.cause;
    const calls = data.cases.map(c => c.answers[key][method]).filter(a => !a.reused);
    console.log(key,method,'correct',data.cases.filter(correct).length,'matched subset',matched.filter(correct).length,
      'cited',calls.filter(a => a.cited).length,'of',calls.length);
  }
  console.log(key,'repeat correct',matched.filter(c => c.answers[key].repeat.cause === c.cause).length,
    'category changes from baseline',matched.filter(c => c.answers[key].repeat.cause !== c.answers[key].plain.cause).length);
  for (const c of matched) {
    const {plain,rag} = c.answers[key];
    if (plain.cause !== rag.cause) console.log(key,c.id,plain.cause,'->',rag.cause,'reference',c.cause);
  }
}
const path = new URL('../docs/rag-data.js',import.meta.url);
const script = 'window.RAG = ' + JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e') + ';\n';
if (process.argv.includes('--build')) writeFileSync(path,script);
else assert(readFileSync(path,'utf8').replaceAll('\r\n','\n') === script, 'Stale rag-data.js, run npm run replay');
