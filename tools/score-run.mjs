// Score a caller-supplied diagnosis offline. Labels never enter diagnose.mjs.
import { readFileSync } from 'node:fs';
import { score } from '../core/score.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const [evidence, key, answer] = process.argv.slice(2);
if (!answer) {
  console.error('Usage: node tools/score-run.mjs <evidence.json> <key.json> <answer.json>');
  process.exit(2);
}
try {
  const result = score(read(evidence),read(key),read(answer));
  console.log(JSON.stringify(result,null,2));
} catch {
  console.error('Check the input paths, JSON and group membership. Each test ID must appear exactly once.');
  process.exitCode = 1;
}
