# Fault lab

A self-contained, synthetic shop with injected faults and a Playwright capture CLI that produces evidence bundles and a separate scoring key. No external network traffic is made: every request is served by Playwright routing on the reserved `.test` domain, and any other host is blocked.

## Run

Needs Node 22 or newer. From the repository root:

```
npm ci
npx playwright install chromium
npm run collect -- dev work/dev
npm run collect -- eval work/eval
```

The output directory is relative to the current directory.

| File | Content | Who may see it |
|---|---|---|
| `evidence.json` | one item per affected test per fault | investigator and baseline |
| `key.json` | true cause, summary and item ids per fault | scorer only |
| `checks.json` | pass/fail counts and any unexpected result | QA review |

`faults.mjs` and `key.json` are ground truth. Do not include them, or this folder's source, in model input. Do not tune prompts or the baseline on the eval split.

## Layout

- `shop.mjs`: in-memory store, pages and client scripts
- `tests.mjs`: browser checks, each run in its own browser context with a fresh store
- `faults.mjs`: the fault list and the expected outcome of every attempt
- `collect.mjs`: runner, recorder and validation

## Splits

- `dev`: 7 faults (5 product, 1 test, 1 infrastructure)
- `eval`: 15 different faults (5 per cause)

Some faults break several tests, some tests are broken by different faults in separate runs, and some failures repeat only on certain attempts.

## Fault validation

1. Every test runs 3 times with no fault. All attempts must pass, otherwise no fault is run.
2. Every test then runs 3 times under each fault, one fault at a time.
3. Each test's pass/fail pattern must equal the one declared in `faults.mjs`; tests not declared there must pass.
4. Any difference is listed in `checks.json`, the command exits with code 1, and `evidence.json` and `key.json` are not written. Files left by an earlier successful run are not removed.

An item's evidence comes from its first failing attempt. Its id is a hash, and items are ordered by id.

## Limitations

- The data and faults are synthetic and hand-made. Results on them do not show how an investigator performs on a real project.
- One fault is active per run, so interacting faults are not covered.
- Intermittent patterns are scripted by attempt number (or follow from a per-attempt order number), not random.
- Network faults are simulated by request routing, not by a real network or server.
- "Test code" in an item is the list of calls the recording driver executed, written in Playwright Test style. Checks use the driver's own polling, not `@playwright/test`. Stack frames point into `tests.mjs`.
- Some cases are ambiguous without a product specification, for example a test asserting outdated wording against a product that shows the wrong wording.
