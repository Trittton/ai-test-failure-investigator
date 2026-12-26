# Capturing Playwright traces

Both labs can record a real Playwright trace for the failing attempt that supplies each item's screenshot.

```sh
node vision/lab.mjs work/vision --trace
node lab/collect.mjs dev work/dev --screens --trace
node lab/collect.mjs eval work/eval --screens --trace
```

Output is `<output-directory>/traces/<item-id>.zip`, named by the same opaque id as the item and its PNG. Open one with:

```sh
npx playwright show-trace work/vision/traces/<item-id>.zip
```

## What is recorded

- Tracing starts before the page is loaded, with `snapshots` and `screenshots` on and `sources` off.
- It stops after the failure screenshot. Passing attempts and controls write no trace.
- The shop lab traces only the attempt that each fault's expected pattern says fails first. If the results differ from the pattern, the run fails and writes no traces.
- The vision lab traces the first attempt of each case, the one that supplies the PNG.

## Keep raw zips local

Write them under `work/`, which Git ignores. Do not commit or upload them.

`sources: false` leaves out source files, but a trace can still hold absolute local file paths (which may include your user name), call arguments, page content, and network data. The shop's text evidence redacts the password; its raw trace does not. Treat a raw zip as unsanitized, and do not give it to a model as evidence.

A run does not remove zips left in `traces/` by an earlier run, so use a fresh output directory.
