// Contract fixture only. In the actual application workflow Playwright keeps its native exit code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(r.action.engine, 'rules');
assert.equal(r.action.outcome, 'failed');
assert.equal(r.counts.total, 2);
assert.equal(r.counts.failed, 1);
assert.equal(r.counts.passed, 1);
assert.equal(r.counts.globalErrors, 0);
assert.deepEqual(r.tests.map(t => t.attempts), [['fail', 'fail']]);
assert.equal(r.groups.length, 1);
assert.equal(r.groups[0].cause, 'unknown');
assert.deepEqual(r.groups[0].evidence, ['Expected: "$128.00"', 'Received: "$140.00"']);
