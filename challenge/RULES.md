# Improved rule baseline (v1.1)

`improvedRules(bundle)` in [`rules.mjs`](rules.mjs) has the same contract as `rules(bundle)` in [`core/investigate.mjs`](../core/investigate.mjs), which it reuses without changing. It reads only the evidence, never a key.

## Signals, in order

1. Transport errors, including `net::ERR_TIMED_OUT`: `infrastructure`.
2. 502–504, or another 5xx whose body names a failed dependency: `infrastructure`.
3. Other environment errors recognised by v1 (disk, memory, browser, port).
4. A write rejected as incomplete, where the test filled the named field only after clicking: `test`.
5. A hard-coded identifier that differs from the one the server issued: `test`.
6. Weak evidence: `unknown`. This covers unexplained intermittent failures, one-word text differences and unexpected 4xx responses.
7. Everything else keeps the v1 cause.

Items are grouped only when their endpoint, or their selector and exact values, match. `unknown` items from steps 6 and 7 are never merged.

## Tuning and evaluation

The rules were written with the v1 `dev` and `eval` records in view. Both are therefore **public tuning data**, and results on them say nothing about how well the rules generalise. Only incidents kept separate and hidden during development can measure that.

## Limitations

- **Heuristics, not proof.** A network error can be incidental to the failing assertion, or caused by a wrong URL in the test or the application. A 502–504 can come from an application defect.
- **Wrong test expectations mostly look like product defects.** A wrong button, search term or expected value usually leaves no trace that separates it from a bug.
- **Missing elements default to `test`** (inherited from v1), although the product may have failed to render them.
- **Under-grouping.** One defect that shows up with different selectors or values, such as a formatting bug on several pages, is split into several groups.
- **Over-grouping is still possible** when unrelated faults produce the same endpoint and status, or the same selector and values.
- **Narrow input formats.** Mismatches must read `<selector>: expected X, received Y`. Action order is read from `click` and `fill` with a literal selector. Identifiers must look like `ABC-123`.
- **English only.** The wording and response-body checks match English words.
- **Clipped evidence.** Truncated response bodies or short step histories can hide the signal.
