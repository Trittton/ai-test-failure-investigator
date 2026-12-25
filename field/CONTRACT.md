# Field probe contract

A probe reproduces a real, publicly reported library bug: its checks fail on the release with the bug and pass after the upgrade.

```sh
node field/collect.mjs <output-directory>
```

Install the dependencies in `field/deps` first. The collector does not install anything.

## Dependencies

For every case, `field/deps/package.json` declares two exact aliases:

```json
{
  "dependencies": {
    "example-case-before": "npm:example@1.0.0",
    "example-case-after": "npm:example@1.0.1"
  }
}
```

The declared aliases and the installed names and versions in `field/deps/node_modules` must match the probe.

`run(lib)` receives `module.exports` for a CommonJS package and the module namespace for an ES module (use `lib.default` for its default export). ESM-only packages may require Node.js 22.15 or newer.

## Probe files

Each `field/probes/*.mjs` file exports an array named `probes`. At least one probe is required in total.

```js
export const probes = [{
  id: 'example-case',
  package: 'example',
  before: '1.0.0',
  after: '1.0.1',
  issue: 'https://github.com/owner/example/issues/1',
  summary: 'What was wrong.',
  checks: [
    { title: 'Adds integers', code: 'add(1, 2)', expected: 3, run: (lib) => lib.add(1, 2) },
    { title: 'Adds negative integers', code: 'add(-1, -2)', expected: -3, run: (lib) => lib.add(-1, -2) },
  ],
  control: {
    title: 'Adds zero',
    code: 'add(2, 0)',
    expected: 20, // deliberately wrong
    correct: 2,
    reason: 'Adding zero leaves a number unchanged.',
    run: (lib) => lib.add(2, 0),
  },
}];
```

| Field | Rule |
| --- | --- |
| `id` | Unique; lowercase letters, digits, `.`, `_`, `-`. |
| `package` | npm package name. |
| `before`, `after` | Different exact versions. |
| `issue` | `https://github.com/...` link to a public issue, pull request, commit, comparison or release. |
| `summary`, `title`, `code`, `reason` | Non-empty strings. |
| `checks` | At least two real checks. |
| `expected`, `correct` | `null`, a string, a finite number or a boolean. |
| `run` | Synchronous or asynchronous function returning one of those primitive types. |

`code` is published as written; the collector does not execute it. Keep it consistent with `run`.

## Validation

Values are compared with `===`. Every test runs three times per release and must return the same value each time.

- A real check must differ from `expected` on `before` and equal `expected` on `after`.
- A control is an intentionally incorrect test against the fixed release. Its `run` returns what the library actually does, which must equal `correct`. Write `correct` by hand from the documented behavior, not from the output of `run`. `expected` must differ from `correct`.

A thrown error, a rejected promise or a result that takes longer than 10 seconds is invalid. If an exception is the behavior under test, catch it in `run` and return a stable primitive, such as `error.name`. The time limit cannot interrupt a synchronous infinite loop.

Published strings must not contain stack traces or paths under the project, home or temporary directories.

## Output

On success the collector writes `<output-directory>/corpus.json`:

```text
{ schema: 1, cases: [{
  id, package, before, after, issue, summary,
  checks: [{ id, title, code, expected, before: [values], after: [values] }],
  control: { id, title, code, expected, correct, reason, after: [values] }
}] }
```

Each check and control gets an ID derived from a hash of its `code` and `title`. The ID does not reveal the test type and stays the same while both strings are unchanged. The pair must therefore be unique across all cases.

All detected errors are reported together on standard error, with stack traces where available. A case with invalid metadata or a package that cannot be loaded is not run, so fixing it may reveal further errors. On failure the exit code is 1 (2 for wrong usage) and `corpus.json` is not written; a file left by an earlier run is not removed.
