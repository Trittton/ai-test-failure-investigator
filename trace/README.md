# Investigate a failed test with Playwright trace tools

[Replay a recorded investigation](https://trittton.github.io/ai-test-failure-investigator/trace.html) · [Compare methods](https://trittton.github.io/ai-test-failure-investigator/trace.html#comparison)

The first request includes the text report and a description of five read-only tools. The model chooses the failing test, the tool and a short reason for each request. The [controller](agent.mjs) validates the whole batch, reads the requested records, and sends the results back. It rejects duplicate requests, unknown IDs, unexpected fields and unsupported tools. There is no shell, arbitrary file access or browser control in this loop.

| Tool | What the agent gets |
| --- | --- |
| actions | Playwright operations, selectors and outcomes |
| network | Fixture paths, HTTP status or network failure |
| console | Warnings and errors |
| dom | A text outline reconstructed from the last main-frame snapshot and references to earlier snapshots |
| screen | The failure PNG for that history, captured alongside the trace |

One round is mandatory. The model can ask for up to six results in each of three rounds. Requests in a round are simultaneous decisions. A later round can use earlier observations. A final answer groups all items and gives a likely cause, observations and a next check. The model never receives the key.

## What the recording shows

- The agent answered seven of eight matched cases correctly. It identified a redundant address prompt where the screenshot run abstained. It abstained on a scrolling checkout where the screenshot run blamed the product. A DOM snapshot alone cannot establish what should be above the fold.
- Of the eight separate investigations, seven used one round. The missing-item investigation requested the screen in a second round after inspecting the page, actions and network. Across all eight there were 31 tool requests including six images.
- The shop ran as a single batch. Nine tool requests across six of 29 histories included one screenshot. The agent and both earlier model methods grouped all 29 correctly (36 matching pairs, zero extra or missed) and classified 15 of 15 causes correctly.
- Cumulative model time was 95.9 s versus 46.2 s for the matched screenshot run, and 43.0 s versus 28.8 s for the shop. These sums include CLI startup and network delay. They exclude browser collection. The subscription provided no per-run price.

### Limitations and recovery

These are known synthetic examples. The [v1.3 baseline](../vision/README.md) supplies the exact text inputs and frames, including a shared text ID for each matched pair. The new trace captures reproduced every expected failure pattern and all 37 PNGs byte-for-byte. Two shop histories had changes in order or membership of their last three network events. The agent could see the new full request list via the network tool. The experiment changes both the available evidence and the number of model calls. One recording cannot isolate their effects. The [public CI archive](../incidents/README.md) is outside the scores.

One of nine investigations produced a malformed final answer. After observing the failure we added a [single format retry](format.mjs). No investigation was rerun for a better diagnosis. The retry received only the malformed string and formatting instructions. It removed two stray closing characters before nextCheck and preserved every field and value. Strict first-pass scoring would give six correct, one invalid and one unknown on the matched set. Both replies and the extra time are included in [the recording](../records/trace/pairs-runs.json).

## Reproduce locally

From the repository root with Node 22 or later, use new output directories.

~~~sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
npm run verify
npm run replay
node tools/check-trace.mjs
~~~

Verification recreates model requests from recorded tool decisions, checks the input hashes against saved calls and replays the controller. It grades the final groups and compares the generated site with the published data. The [recordings](../records/trace/) used claude-sonnet-5-6 at medium effort in fresh sessions with built-in tools disabled. The host supplied previous observations on each turn. The site and CI use the saved answers offline.

To [record new traces](CAPTURE.md) and build the local evidence index:

~~~sh
node vision/lab.mjs work/pairs --trace
node trace/collect.mjs work/pairs
node lab/collect.mjs eval work/shop --screens --trace
node trace/collect.mjs work/shop
~~~

The [extractor](extract.mjs) reads two streams from each ZIP in memory. It uses the pinned Playwright 1.57 archive reader and snapshot format. It supports the two synthetic labs, including inline pages with no network. It omits source files, headers and bodies. DOM text and screenshots may still contain sensitive content. Keep raw archives under work/ and review any data before sharing it. This is not a general-purpose redactor.

## Optional live run

Set INVESTIGATOR_MODEL to a vision-capable model on an OpenAI-compatible chat completions endpoint. The default base is http://127.0.0.1:11434/v1. Configure INVESTIGATOR_BASE_URL and optionally INVESTIGATOR_API_KEY for another provider. Remote endpoints require HTTPS and may charge for use.

~~~sh
node trace/live.mjs work/shop/evidence.json work/shop/signals.json work/shop/images
~~~

This sends one batch and prints the final answer and tool history. Use the [episode builder](protocol.mjs) to reproduce the isolated matched protocol. Sending both members together would reveal the contrast. The local adapter uses the provider’s own chat format. It can produce different answers from the recordings.
