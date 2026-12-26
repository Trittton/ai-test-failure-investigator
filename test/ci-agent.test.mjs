import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnoseCI, investigateCI } from '../ci/agent.mjs';

const ID = '0123456789';
const input = {
  id: ID,
  step: 'Run checks',
  diagnostic: ['diagnostic-marker'],
  context: ['context-marker'],
  environment: ['environment-marker'],
};
const HIDDEN = [...input.diagnostic, ...input.context, ...input.environment];

const request = (tool, id = ID) => ({ calls: [{ id, tool, reason: `read ${tool}` }] });
const answer = {
  groups: [{ ids: [ID], cause: 'unknown', hypothesis: 'h', evidence: ['diagnostic-marker'], nextCheck: 'n' }],
};

// Replays fixed replies and records exactly what each call received.
function script(...replies) {
  const seen = [];
  const ask = async (text, images) => {
    assert.ok(seen.length < replies.length, 'unexpected extra ask');
    seen.push({ text, images: structuredClone(images) });
    return structuredClone(replies[seen.length - 1]);
  };
  return { ask, seen };
}

const rejects = (replies, message, data = input) => assert.rejects(
  investigateCI(data, script(...replies).ask), { name: 'TypeError', message },
);

test('the first message holds only the id and failed step', async () => {
  const { ask, seen } = script(request('diagnostic'), answer);
  await investigateCI(input, ask);
  const { text, images } = seen[0];
  assert.deepEqual(images, []);
  assert.ok(text.endsWith(`${JSON.stringify({ id: ID, step: input.step })}\n\nInvestigation round 1 of 3. Request evidence with "calls".`));
  for (const hidden of HIDDEN) assert.ok(!text.includes(hidden));
});

test('each round reveals only the requested list', async () => {
  const { ask, seen } = script(request('context'), request('environment'), request('diagnostic'), answer);
  const result = await investigateCI(input, ask);

  assert.deepEqual(seen.map(({ text }) => HIDDEN.map((hidden) => text.includes(hidden))), [
    [false, false, false],
    [false, true, false],
    [false, true, true],
    [true, true, true],
  ]);
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i].text.startsWith(seen[i - 1].text));
  assert.ok(seen.every(({ images }) => images.length === 0));
  assert.ok(seen[3].text.includes('No investigation rounds remain.'));
  assert.ok(!seen[3].text.includes('PNG'));
  assert.deepEqual(result, {
    response: answer,
    steps: ['context', 'environment', 'diagnostic'].map((tool, index) => (
      { round: index + 1, id: ID, tool, reason: `read ${tool}`, result: input[tool] }
    )),
  });
});

test('unavailable evidence stays empty', async () => {
  const { ask } = script(request('environment'), answer);
  const { steps } = await investigateCI({ ...input, environment: [] }, ask);
  assert.deepEqual(steps[0].result, []);
});

test('the caller and the callback cannot alter the evidence', async () => {
  const source = structuredClone(input);
  let turn = 0;
  const result = await investigateCI(source, async () => {
    turn += 1;
    if (turn === 1) {
      source.context.push('added later');
      return request('context');
    }
    return answer;
  });
  assert.deepEqual(result.steps[0].result, input.context);
  result.steps[0].result.push('changed');
  assert.deepEqual(source.context, [...input.context, 'added later']);
});

test('enforces the protocol limits', async () => {
  await rejects([answer], /request evidence before answering/);
  await rejects([{ calls: [] }], /expected exactly 1 call/);
  await rejects([{ calls: [...request('context').calls, ...request('diagnostic').calls] }], /expected exactly 1 call/);
  await rejects([request('screen')], /unknown tool/);
  await rejects([request('step')], /unknown tool/);
  await rejects([request('context', 'aaaaaaaaaa')], /unknown id/);
  await rejects([{ calls: [{ ...request('context').calls[0], path: 'x' }] }], /unexpected field "path"/);
  await rejects([{ ...request('context'), ...answer }], /unexpected field "calls"/);
  await rejects([request('context'), request('context')], /already requested/);
  await rejects(
    [request('diagnostic'), request('context'), request('environment'), request('diagnostic')],
    /final answer is required/,
  );
});

test('validates the final answer against the single id', async () => {
  const group = answer.groups[0];
  const bad = [
    [{ groups: [] }, /omitted/],
    [{ groups: [group, group] }, /duplicate id/],
    [{ groups: [{ ...group, ids: ['aaaaaaaaaa'] }] }, /unknown id/],
    [{ groups: [{ ...group, evidence: [] }] }, /evidence/],
    [{ groups: [{ ...group, extra: 1 }] }, /unexpected field "extra"/],
  ];
  for (const [reply, message] of bad) {
    await rejects([request('diagnostic'), reply], message);
    await assert.rejects(diagnoseCI(input, script(reply).ask), { name: 'TypeError', message });
  }
});

test('one-shot diagnosis shows every list with the same category instructions', async () => {
  const agent = script(request('diagnostic'), answer);
  await investigateCI(input, agent.ask);
  const single = script(answer);
  assert.deepEqual(await diagnoseCI(input, single.ask), { response: answer, steps: [] });

  const { text, images } = single.seen[0];
  assert.deepEqual(images, []);
  for (const hidden of HIDDEN) assert.ok(text.includes(hidden));
  assert.ok(!text.includes('INVESTIGATION TOOLS'));
  const shared = text.split('\n\nAll recorded observations')[0];
  assert.ok(shared.includes('- infrastructure:'));
  assert.ok(agent.seen[0].text.startsWith(shared));
  await assert.rejects(diagnoseCI(input, script(request('context')).ask), /missing field "groups"/);
});

test('rejects bad input before asking', async () => {
  const never = async () => assert.fail('ask must not run');
  const { step, ...missing } = input;
  const bad = [
    [null, /expected an object/],
    [missing, /missing field "step"/],
    [{ ...input, label: 'product' }, /unexpected field "label"/],
    [{ ...input, path: 'log.txt' }, /unexpected field "path"/],
    [{ ...input, id: 'ABCDEF0123' }, /10 lowercase hex/],
    [{ ...input, id: '012345678' }, /10 lowercase hex/],
    [{ ...input, id: 1234567890 }, /10 lowercase hex/],
    [{ ...input, step: ' ' }, /input\.step/],
    [{ ...input, diagnostic: [] }, /must not be empty/],
    [{ ...input, diagnostic: [' '] }, /must not be empty/],
    [{ ...input, context: 'log.txt' }, /context: expected an array of strings/],
    [{ ...input, environment: [1] }, /environment: expected an array of strings/],
  ];
  for (const run of [investigateCI, diagnoseCI]) {
    for (const [data, message] of bad) await assert.rejects(run(data, never), { name: 'TypeError', message });
    await assert.rejects(run(input), /ask: expected a function/);
  }
});
