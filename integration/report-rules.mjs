import { rules, validateResponse } from '../core/investigate.mjs';

// The JSON reporter can say "waiting for getBy..." even when the element
// resolved repeatedly. A value mismatch alone cannot identify the faulty side.
export function reportRules(bundle) {
  const rest = [];
  const mismatches = [];
  for (const item of bundle.items) {
    const expected = item.error.match(/^ *Expected(?: (?:string|pattern|substring))?: *(.+)$/im);
    const received = item.error.match(/^ *Received(?: (?:string|value))?: *(.+)$/im);
    if (!expected || !received || !/locator resolved to /i.test(item.error)) {
      rest.push(item);
      continue;
    }
    mismatches.push({
      ids: [item.id],
      cause: 'unknown',
      hypothesis: 'The locator resolved. The displayed value differs from the test expectation.',
      evidence: [expected[0].trim(), received[0].trim()],
      nextCheck: 'Compare the expected and displayed values with the requirement and the data used by this test.',
    });
  }
  const ordinary = rules({ ...bundle, items: rest });
  return validateResponse(bundle, { groups: [...ordinary.groups, ...mismatches] });
}
