import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

test('recorded model outputs, baseline, scoring and interactive report agree', () => {
  const output = execFileSync(process.execPath,['tools/verify.mjs'],{encoding:'utf8'});
  assert.match(output,/eval: verified/);
});
test('CLI can diagnose without a key or network', () => {
  const args = ['tools/diagnose.mjs','records/dev/evidence.json'];
  const result = JSON.parse(execFileSync(process.execPath,args,{encoding:'utf8'}));
  assert(result.groups.length>0);
  assert(existsSync('docs/index.html'));
});
