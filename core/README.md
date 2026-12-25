Investigator core: validates public evidence bundles, groups failing tests by likely cause (a deterministic rules reference or an OpenAI-compatible LLM), and scores responses against a separate key.

## Modules

| File | Exports |
|---|---|
| `investigate.mjs` | `validateBundle(bundle)`, `validateResponse(bundle, response)`, `rules(bundle)`, `prompt(bundle)` |
| `score.mjs` | `score(bundle, key, response)` |
| `live.mjs` | `generate(bundle)` (async) |

The validators return their validated input and throw `TypeError` on any violation, including unexpected fields. A bundle may be empty; every item needs at least one attempt.

## Rules reference

`rules` reads only the observed evidence. It checks, in order: environment errors, gateway statuses (502-504), faults in test code, other 5xx responses, application script errors, missing elements, failed assertions, and 4xx responses. It never uses `attempts` to choose a cause or a group. It is a heuristic baseline: a missing element is classed as `test` and a failed assertion as `product`, although either can be wrong.

## Scoring conventions

- The key must cover every bundle item exactly once, hold at least one case, and use only `product`, `test` or `infrastructure`.
- The unit of `correct` and `total` is the key case (one injected defect), not the item or retry.
- A case is correct only if every one of its items is in a group with the case's cause. `unknown` is never correct. Grouping does not affect `accuracy`.
- `accuracy` is `correct / total`, from 0 to 1.
- `byCause` has `{correct, total, accuracy}` per key cause; `accuracy` is `null` when that cause has no cases.
- Pair metrics count each unordered pair of items once. `tp`: same group and same case. `fp`: same group, different cases. `fn`: same case, different groups.
- `pairPrecision` is 1 when no pairs were predicted, `pairRecall` is 1 when the key has no pairs, and `pairF1` is 0 when both are 0. Read them together with `tp`, `fp` and `fn`: all-singleton answers get precision 1.

## Live provider

| Variable | Meaning |
|---|---|
| `INVESTIGATOR_MODEL` | Required model name |
| `INVESTIGATOR_BASE_URL` | Default `http://127.0.0.1:11434/v1` |
| `INVESTIGATOR_API_KEY` | Optional bearer key |

One request, no retries, no fallback provider, no redirects, 180 s timeout. A key is refused over plain `http` unless the host is loopback. The evidence is sent to whatever URL you configure, so use `https` for remote hosts. If you enable Node's environment proxy support, keep loopback hosts in `NO_PROXY`.

Test with `node --test test/core.test.mjs`.
