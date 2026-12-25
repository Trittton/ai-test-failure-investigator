// Run diagnostics on an evidence bundle only. No labels are loaded by this command.
import { readFile } from 'node:fs/promises';
import { prompt, rules, validateBundle, validateResponse } from '../core/investigate.mjs';

import { improvedRules } from '../challenge/rules.mjs';
import { mask } from '../challenge/protocol.mjs';

const args = process.argv.slice(2);
// Screenshots are uploaded only when this flag names a directory.
const flag = args.indexOf('--screens');
const screens = flag === -1 ? undefined : args.splice(flag, 2)[1];
const [path, mode = 'rules', variant = 'full1'] = args;
const badScreens = args.some((arg) => arg.startsWith('--screens'))
  || (flag !== -1 && (mode !== 'live' || !screens || screens.startsWith('--')));
if (!path || !['rules', 'revised', 'live', 'prompt'].includes(mode) || badScreens) {
  console.error('Usage: node tools/diagnose.mjs <evidence.json> [rules|revised|prompt|live] [full1|noCode|noNetwork|noLogs] [--screens <directory> (live only)]');
  process.exit(2);
}
try {
  const bundle = mask(JSON.parse(await readFile(path, 'utf8')),variant);
  validateBundle(bundle);
  if (mode === 'prompt') console.log(prompt(bundle));
  else {
    const options = screens === undefined ? {}
      : { screenshots: await (await import('../vision/attach.mjs')).screenshots(bundle, screens) };
    const response = mode === 'rules' ? rules(bundle) : mode === 'revised' ? improvedRules(bundle) : await (await import('../core/live.mjs')).generate(bundle, options);
    validateResponse(bundle, response);
    console.log(JSON.stringify(response, null, 2));
  }
} catch (error) {
  console.error('Diagnosis failed:', error.message);
  process.exitCode = 1;
}
