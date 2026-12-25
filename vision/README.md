# Screenshot experiment

[Open the comparison](https://trittton.github.io/ai-test-failure-investigator/vision.html) · [View the recordings](../records/vision/)

## What happened

Sonnet read both invoices correctly and distinguished a missing item from an item listed under a different tab. It correctly classified one of the two address dialogs and one of the two checkout layouts. It left the redundant address dialog unresolved. On the scrolling checkout it took the test title as a product requirement and blamed the page. A screenshot cannot establish the expected layout. A design specification would help more there.

| Data | Method | Correct category | Wrong category | Unknown | Grouping F1 |
| --- | --- | ---: | ---: | ---: | ---: |
| Matched | Revised rules | 3 | 3 | 2 | — |
| Matched | Text | 0 | 0 | 8 | — |
| Matched | Text and image | 6 | 1 | 1 | — |
| Shop | Revised rules | 12 | 2 | 1 | 0.84 |
| Shop | Text | 15 | 0 | 0 | 1.00 |
| Shop | Text and images | 15 | 0 | 0 | 1.00 |

Only the cause category and grouping are scored. A plausible explanation can still be wrong. The [answer key](../records/vision/pairs/key.json) describes the intent of each simulated page. Treat the results as a demonstration of identifiable visual clues. They cannot establish a typical accuracy gain.

## Reproduce the inputs and replay

From the repository root with Node 22 or later, use fresh output directories.

~~~sh
npm ci --ignore-scripts
npx playwright install chromium
node vision/lab.mjs work/pairs
node lab/collect.mjs eval work/shop --screens
npm run verify
npm run replay
node tools/check-vision.mjs
~~~

The first two Node commands generate new browser evidence. Verification and replay read the published snapshot. Neither contacts a model. Repeating browser capture can change text event order and PNG bytes. The recording uses a 900 × 560 Chromium viewport and synthetic identities.

- [Matched lab](LAB.md) uses three failing and three passing attempts per case. A control changes either the test or the page. Within a pair even the model-facing ID is identical. The text response is reused across the two cases. A definite guess would therefore score one of two. Each image is shown in a separate session. The model never sees the other image.
- [Shop](SHOP.md) keeps the 15 published causes. Both arms use the same fresh capture of 29 failing histories. One batch per arm allows grouping. A second collection with matching control and fault viewports reproduced all 57 control passes, the same affected tests and all 29 PNGs. Some network events arrived in a different order. The original snapshot remains unchanged.
- [Request builder](inputs.mjs) provides the system instruction and exact user content. Both arms use the existing investigation prompt. The image arm adds attachment instructions, ID labels and PNGs. No keys, screen source code or case names from the answer key are supplied.
- Each distinct request ran in a fresh Claude Code session with tools disabled, medium effort and model ID `claude-sonnet-5-6` on a subscription. Four shared text calls, eight image calls and two shop batches produced 14 recorded answers. A separate transport check used an invoice image in a fresh session before scoring. There was no selection among repeated answers. Times include CLI startup and network delay and sum distinct calls.
- [Verification](verify.mjs) recomputes SHA-256 over JSON containing the system string and content array including PNG bytes encoded in base64. It checks every saved answer against its request, restores original item IDs for display, runs the revised rules and [scores](../challenge/protocol.mjs) all three methods. Input hashes detect changes to the recorded inputs. They cannot authenticate the origin of a model answer.

## Live input

With a vision-capable OpenAI-compatible endpoint configured as in the [main README](../README.md#run-a-model-yourself), this command sends the shop bundle and all 29 matching PNGs to that endpoint. Check provider limits and cost first.

~~~sh
node tools/diagnose.mjs records/vision/shop/evidence.json live full1 --screens docs/frames/shop
~~~

Omitting `--screens` keeps the request text-only. Image input requires a directory of regular PNG files named after the opaque item IDs. The adapter checks names, file type, byte limits and PNG signatures. It does not redact pixels. Inspect images before sharing them. Remote image requests require HTTPS.

The live command submits a whole bundle together. For the matched protocol, use the separate request objects yielded by `inputs('pairs', 'vision')` or `inputs('pairs', 'text')` in [inputs.mjs](inputs.mjs). Deduplicate by the request hash before calling a model.
