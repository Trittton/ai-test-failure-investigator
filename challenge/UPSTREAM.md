# Upstream bug probes

Two real, non-security bugs in released npm packages, reproduced in Node. They are standalone external validity probes: a check that the investigator's evidence format can carry failures that were not injected by this project. **Their results are not pooled with the synthetic score.**

| Package | Before | After | Bug | Upstream |
|---|---|---|---|---|
| dayjs | 1.11.20 | 1.11.21 | The unsupported format token Y renders the time zone offset instead of staying literal | [issue 3015](https://github.com/iamkun/dayjs/issues/3015), [PR 3016](https://github.com/iamkun/dayjs/pull/3016) |
| date-fns | 3.0.5 | 3.0.6 | `areIntervalsOverlapping` sorts bounds lexicographically, so for example `900` and `1100` are swapped | [issue 3614](https://github.com/date-fns/date-fns/issues/3614), [PR 3628](https://github.com/date-fns/date-fns/pull/3628) |

## Run

From the repository root:

```sh
npm ci --prefix challenge/upstream
node challenge/upstream.mjs OUTDIR
```

`challenge/upstream/` has its own package file and lockfile, which install both versions of each package side by side under the aliases `day-before`, `day-after`, `dates-before` and `dates-after`.

Each bug has two original examples. Every example runs 3 times on each version, and must fail every time before the fix and pass every time after it. Otherwise, or if an installed version differs from the table, the script stops without writing output.

## Output

| File | Contents |
|---|---|
| `evidence.json` | Evidence bundle in the schema of `core/investigate.mjs`, built only from the failing versions. Item ids are opaque, and there are no version labels, issue numbers or paths |
| `key.json` | One `product` case per bug, listing its item ids |
| `checks.json` | Node version, package versions, upstream links and every observed result before and after the fix |

Give an investigator `evidence.json` only. `key.json` and `checks.json` reveal the answers.

## Limits

- Two hand-picked bugs are far too few to estimate accuracy.
- Both are `product` faults in small library calls, with no browser, network or console evidence. They say nothing about telling causes apart.
- These bugs and their fixes are public, so a model may have seen them in training.
- The expected values come from a simple contract: a single Y stays literal, and an interval nested inside another overlaps it.
- The examples are written for this project; no code is copied from the upstream repositories.
