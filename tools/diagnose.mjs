// Run diagnostics on an evidence bundle only. No labels are loaded by this command.
import { readFile } from 'node:fs/promises';
import { prompt, rules, validateBundle, validateResponse } from '../core/investigate.mjs';

const [path, mode = 'rules'] = process.argv.slice(2);
if (!path || !['rules', 'live', 'prompt'].includes(mode)) {
  console.error('Usage: node tools/diagnose.mjs <evidence.json> [rules|prompt|live]');
  process.exit(2);
}
try {
  const bundle = JSON.parse(await readFile(path, 'utf8'));
  validateBundle(bundle);
  if (mode === 'prompt') console.log(prompt(bundle));
  else {
    const response = mode === 'rules' ? rules(bundle) : await (await import('../core/live.mjs')).generate(bundle);
    validateResponse(bundle, response);
    console.log(JSON.stringify(response, null, 2));
  }
} catch (error) {
  console.error('Diagnosis failed:', error.message);
  process.exitCode = 1;
}
