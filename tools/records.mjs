import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { rules, prompt, validateBundle, validateResponse } from '../core/investigate.mjs';
import { score } from '../core/score.mjs';
import assert from 'node:assert/strict';

export const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const readJSON = path => JSON.parse(read(path));
export const splitNames = ['dev', 'eval'];
export function frozenFiles() {
  const paths = ['core/investigate.mjs', 'core/score.mjs'];
  return Object.fromEntries(paths.map(f => [f, hash(read(f))]));
}
export function replay() {
  const runs = {};
  for (const split of splitNames) {
    const directory = 'records/' + split + '/';
    const bundle = readJSON(directory + 'evidence.json');
    const key = readJSON(directory + 'key.json');
    const saved = readJSON(directory + 'run.json');
    validateBundle(bundle);
    assert.deepEqual(saved.frozen, frozenFiles(), 'Rules or scoring changed since recording');
    assert.equal(saved.promptHash, hash(prompt(bundle)), 'Prompt / evidence differs from recording');
    assert.equal(saved.keyHash, hash(JSON.stringify(key)), 'Labels changed since recording');
    assert.deepEqual(rules(bundle), saved.rules.response, 'Rule replay differs');
    const models = [saved.rules, saved.llm].map(model => {
      validateResponse(bundle, model.response);
      return { ...model, score: score(bundle, key, model.response) };
    });
    runs[split] = { bundle, key, date: saved.date, models };
  }
  return runs;
}
export function serialize(runs) {
  const escaped = JSON.stringify(runs).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  return 'window.REPLAY = ' + escaped + ';\n';
}
