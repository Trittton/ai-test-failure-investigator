// Run diagnostics on an evidence bundle only. No labels are loaded by this command.
import { readFile } from 'node:fs/promises';
import { prompt, rules, validateBundle, validateResponse } from '../core/investigate.mjs';

import { improvedRules } from '../challenge/rules.mjs';
import { mask } from '../challenge/protocol.mjs';

const [path, mode = 'rules', variant = 'full1'] = process.argv.slice(2);
if (!path || !['rules', 'revised', 'live', 'prompt'].includes(mode)) {
  console.error('Usage: node tools/diagnose.mjs <evidence.json> [rules|revised|prompt|live] [full1|noCode|noNetwork|noLogs]');
  process.exit(2);
}
try {
  const bundle = mask(JSON.parse(await readFile(path, 'utf8')),variant);
  validateBundle(bundle);
  if (mode === 'prompt') console.log(prompt(bundle));
  else {
    const response = mode === 'rules' ? rules(bundle) : mode === 'revised' ? improvedRules(bundle) : await (await import('../core/live.mjs')).generate(bundle);
    validateResponse(bundle, response);
    console.log(JSON.stringify(response, null, 2));
  }
} catch (error) {
  console.error('Diagnosis failed:', error.message);
  process.exitCode = 1;
}
