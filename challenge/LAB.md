# v1.1 challenge: two faults at once

A second, independent Playwright lab. It drives **Harbor Desk**, a small self-contained
room-booking dashboard (rooms, bookings, dashboard, billing, team, settings) in Chromium.
All traffic is served by request routing; nothing leaves the machine. It does not use the
v1 shop in `lab/`.

```
node challenge/lab.mjs <output-directory>
```

It needs only Node 22+ and the Playwright version in `package.json`, with Chromium installed
(`npx playwright install chromium`).

## Design

- 28 controlled faults: 8 product, 8 test, 8 infrastructure and 4 deliberately underdetermined.
- 14 batches. Each batch has two independent faults active **together** on the same app,
  affecting disjoint sets of tests.
- Several faults affect two or more tests.
- Similar symptoms have different causes. For example, "booking not saved" can follow from
  missing test input, a network failure or a disputed server answer.
- Some faults are intermittent on a scripted set of attempts.
- Unrelated noise (a telemetry beacon that sometimes fails, a deprecation warning) depends
  only on the run, test and attempt number.

## Verification

A run does the following and writes nothing but `checks.json` if any expectation fails:

1. Clean controls: every test passes in 3 fresh browser contexts.
2. Each fault alone: exactly its own tests fail. Intermittent faults get 3 attempts,
   constant faults 1.
3. Each batch: 3 fresh attempts per test, with the exact pass/fail pattern of both faults.
4. The average evidence item is under 900 characters.

## Output

| File | Content | May an investigator see it? |
| --- | --- | --- |
| `evidence.json` | Same schema as `core/investigate.mjs` expects | Yes |
| `batches.json` | Evidence ids that occurred in the same batch; each id once | Yes |
| `key.json` | Cases with `id`, `ids`, `cause`, `summary` | **No** |
| `checks.json` | Verification record, including fault names | **No** |

Evidence comes from real assertions and from the browser's `response`, `requestfailed`,
`console` and `pageerror` events. The injector writes no log lines of its own. Item ids are
stable hashes, and items are sorted by id.

## The `unknown` label

Four cases are built so that the recorded evidence supports more than one cause. The correct
answer is `unknown`, even though the lab itself injected a specific mechanism.

The key uses `unknown` as a cause. The v1 scorer, `core/score.mjs`, accepts only `product`,
`test` and `infrastructure` in a key, so use the [challenge scoring protocol](README.md) for this key.

## Limits

The faults are scripted and the app is small, so results here say little about real test
suites. The labels are defined by hand. An investigator that can read this directory can
read the answers: `faults.mjs`, `app.mjs` and `ANSWERS.md` are spoilers.
