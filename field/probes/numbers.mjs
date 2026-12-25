// Public functional bug probes for number formatting and structural equality.
// Each `code` string mirrors the call made by the matching `run` function.

const GITHUB = 'https://github.com/';

export const probes = [
  {
    id: 'decimal',
    package: 'd3-format',
    before: '1.4.4',
    after: '1.4.5',
    issue: GITHUB + 'd3/d3-format/releases/tag/v1.4.5',
    summary: 'format("d") must render integers of magnitude 1e21 and above in plain decimal notation, not exponent notation.',
    checks: [
      {
        title: 'formats a large integer',
        code: 'format("d")(1e21)',
        expected: '1000000000000000000000',
        run(lib) { return lib.format('d')(1e21); },
      },
      {
        title: 'formats a large integer with group separators',
        code: 'format(",d")(1e22)',
        expected: '10,000,000,000,000,000,000,000',
        run(lib) { return lib.format(',d')(1e22); },
      },
    ],
    control: {
      title: 'formats a fractional value as an integer',
      code: 'format(",d")(1234567.6)',
      expected: '1,234,567',
      correct: '1,234,568',
      run(lib) { return lib.format(',d')(1234567.6); },
      reason: 'The "d" type rounds to the nearest integer; it does not truncate.',
    },
  },
  {
    id: 'precision',
    package: 'd3-format',
    before: '3.1.0',
    after: '3.1.1',
    issue: GITHUB + 'd3/d3-format/releases/tag/v3.1.1',
    summary: 'precisionFixed and precisionRound must yield NaN for a zero step, instead of treating zero as having exponent 0.',
    checks: [
      {
        title: 'computes fixed precision for a zero step',
        code: 'Number.isNaN(precisionFixed(0))',
        expected: true,
        run(lib) { return Number.isNaN(lib.precisionFixed(0)); },
      },
      {
        title: 'computes rounded precision for a zero step',
        code: 'Number.isNaN(precisionRound(0, 100))',
        expected: true,
        run(lib) { return Number.isNaN(lib.precisionRound(0, 100)); },
      },
    ],
    control: {
      title: 'computes fixed precision for a fractional step',
      code: 'precisionFixed(0.5)',
      expected: 0,
      correct: 1,
      run(lib) { return lib.precisionFixed(0.5); },
      reason: 'A step of 0.5 needs one decimal place to be represented.',
    },
  },
  {
    id: 'sign',
    package: 'd3-format',
    before: '1.4.3',
    after: '1.4.4',
    issue: GITHUB + 'd3/d3-format/releases/tag/v1.4.4',
    summary: 'With the "+" sign option, a negative value that rounds to zero must keep its minus sign rather than turn into a plus.',
    checks: [
      {
        title: 'formats a small negative value with a sign',
        code: 'format("+.1f")(-0.01).startsWith("-")',
        expected: true,
        run(lib) { return lib.format('+.1f')(-0.01).startsWith('-'); },
      },
      {
        title: 'formats a tiny negative value with two decimals',
        code: 'format("+.2f")(-0.001).startsWith("-")',
        expected: true,
        run(lib) { return lib.format('+.2f')(-0.001).startsWith('-'); },
      },
    ],
    control: {
      title: 'formats a small positive value with a sign',
      code: 'format("+.1f")(0.04)',
      expected: '0.0',
      correct: '+0.0',
      run(lib) { return lib.format('+.1f')(0.04); },
      reason: 'The "+" option always prints a sign, including for positive values that round to zero.',
    },
  },
  {
    id: 'multiset',
    package: 'ramda',
    before: '0.32.0',
    after: '0.33.0',
    issue: GITHUB + 'ramda/ramda/pull/3534',
    summary: 'equals on Sets and Maps must match value-equal members one to one; duplicates on the left cannot all match a single member on the right.',
    checks: [
      {
        title: 'compares two sets of objects',
        code: 'equals(new Set([{ n: 1 }, { n: 1 }]), new Set([{ n: 1 }, { n: 2 }]))',
        expected: false,
        run(lib) { return lib.equals(new Set([{ n: 1 }, { n: 1 }]), new Set([{ n: 1 }, { n: 2 }])); },
      },
      {
        title: 'compares two maps with object keys',
        code: 'equals(new Map([[{ id: 1 }, "a"], [{ id: 1 }, "a"]]), new Map([[{ id: 1 }, "a"], [{ id: 2 }, "b"]]))',
        expected: false,
        run(lib) {
          return lib.equals(
            new Map([[{ id: 1 }, 'a'], [{ id: 1 }, 'a']]),
            new Map([[{ id: 1 }, 'a'], [{ id: 2 }, 'b']]),
          );
        },
      },
    ],
    control: {
      title: 'compares sets built in a different order',
      code: 'equals(new Set([{ n: 1 }, { n: 2 }]), new Set([{ n: 2 }, { n: 1 }]))',
      expected: false,
      correct: true,
      run(lib) { return lib.equals(new Set([{ n: 1 }, { n: 2 }]), new Set([{ n: 2 }, { n: 1 }])); },
      reason: 'Set equality ignores insertion order.',
    },
  },
];
