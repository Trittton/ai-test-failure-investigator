# Field experiment · v1.2

[Explore the cases](https://trittton.github.io/ai-test-failure-investigator/field.html) · [Raw observations](../records/field/corpus.json) · [Recorded answers](../records/field/run.json) · [Probe format](CONTRACT.md)

## Library bug or test bug?

Each row is a documented change in an open-source package. We wrote two small examples that fail on the older package and pass on the newer release. Both examples run three times on each version. The 12 reference bugs are counted once each. These are local reproductions of public fixes. We have no original production logs, and the sample is intentionally focused on small deterministic functions.

| Upstream source | Pinned releases | Behaviour |
| --- | --- | --- |
| [d3-format](https://github.com/d3/d3-format/releases/tag/v1.4.5) | 1.4.4 → 1.4.5 | Decimal rendering at large magnitudes |
| [d3-format](https://github.com/d3/d3-format/releases/tag/v3.1.1) | 3.1.0 → 3.1.1 | Precision helpers for zero step |
| [d3-format](https://github.com/d3/d3-format/releases/tag/v1.4.4) | 1.4.3 → 1.4.4 | Signed negative numbers rounding to zero |
| [ramda](https://github.com/ramda/ramda/pull/3534) | 0.32.0 → 0.33.0 | Equality of collections containing value-equal objects |
| [date-fns](https://github.com/date-fns/date-fns/pull/4194) | 4.2.1 → 4.3.0 | Two-digit Chinese month parsing |
| [date-fns](https://github.com/date-fns/date-fns/pull/4195) | 4.2.1 → 4.3.0 | Portuguese week boundaries in the published locale |
| [dayjs](https://github.com/iamkun/dayjs/pull/2861) | 1.11.14 → 1.11.15 | Irish names for days and months |
| [string-width](https://github.com/sindresorhus/string-width/releases/tag/v8.2.1) | 8.2.0 → 8.2.1 | Repeated leading Hangul letters |
| [string-width](https://github.com/sindresorhus/string-width/releases/tag/v9.0.0) | 8.3.0 → 9.0.0 | Thai and Lao vowel widths |
| [marked](https://github.com/markedjs/marked/issues/4176) | 18.2.0 → 18.2.1 | Escaped brackets inside linked code |
| [marked](https://github.com/markedjs/marked/pull/4003) | 18.0.5 → 18.0.6 | Ordered lists and quote boundaries |
| [prettier](https://github.com/prettier/prettier/pull/20140) | 3.9.8 → 3.9.9 | Dollar signs inside Markdown prose |

The control for each case runs on the fixed release with an intentionally wrong expectation. The collector verifies that the observed value matches the corrected expectation all three times. For the Irish examples, the Day.js locale modules require an unaliased Day.js dependency to register their locale object. Each formatting test uses its own pinned package and matching locale object.

We sorted inputs by an opaque ID and sent each to a fresh session. The first failing example for each upstream issue is paired with a separate control in the report only. The second example validates the reproduction. The predictor receives the package name, title, code, error, and observed fail history for exactly one check. It never receives the versions, links, reference explanations, companion check or matching control. [Input builder](inputs.mjs)

Each classification uses the original text prompt, one turn and no tools with Claude Sonnet through a subscription. We store the parsed response, model ID, elapsed milliseconds including CLI startup, and prompt digest. Each case was classified once. Public fixes can appear in model training data. A result can reflect familiarity with a prior version. We judge only the category and include the model's hypotheses for review. In particular, the date-fns week boundary is measured against the cited release change. No claim about a universal calendar convention is required.

The 12 upstream cases yielded 9 product answers, one test answer and two abstentions. The controls yielded 11 test answers and one abstention. In nine pairs both answers matched. The v1.1 rules labelled every isolated check as a product defect. These two sets have different origins and are reported separately.

## Context isolation

The original booking experiment submitted all 48 symptom histories in one request. We used the same evidence, prompt instructions and model ID in three further passes. For each pass, 14 fresh sessions received one original two-fault batch each. There are 42 saved responses in pass order, with each pass following [the original batch list](../records/challenge/batches.json). [Partition and merge checks](isolate.mjs) require each observation exactly once and reject cross-session IDs.

| Known cases correctly classified | Pass 1 | Pass 2 | Pass 3 |
| --- | ---: | ---: | ---: |
| All symptoms together | 24/24 | 23/24 | 24/24 |
| Separate batches | 19/24 | 20/24 | 21/24 |

Every isolated miss was an abstention. All four ambiguous cases received unknown on every pass. The shared input can carry useful clues across tests. The runs happened at different times and the repeats share the same cases. A causal effect or a performance estimate for an unrelated suite would require more data. Session boundaries also rule out cross-batch grouping mistakes.

## Reproduce

Use Node.js 24 and run these commands from the repository root. No model or credentials are required.

```sh
npm ci
npm ci --prefix field/deps --ignore-scripts
node field/collect.mjs work/field
git diff --no-index --exit-code records/field/corpus.json work/field/corpus.json
npm test
npm run verify
```

You can inspect individual inputs by number. There are 24 single-check inputs and 14 booking batches. The optional prompt argument outputs the complete user prompt. The system instruction is in the recorded answers.

```sh
node field/export.mjs field 1 prompt
node field/export.mjs booking 1 > work/input.json
node tools/diagnose.mjs work/input.json revised
```

Use [the live adapter](../README.md#run-a-model-yourself) for new predictions. A hosted provider may charge for use. The public demo only reads recorded data.
