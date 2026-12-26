# AI Test Failure Investigator

Seven Playwright checks failed when the browser lost the connection while loading one cart script. A quantity field, a coupon form and several totals all disappeared. Which failures belong together, and where should an engineer look first?

**[Explore the recorded investigation](https://trittton.github.io/ai-test-failure-investigator/)** · [Inspect the evaluation inputs](records/eval/evidence.json) · [See the scoring rules](core/README.md)

The demo opens on this incident. Pick a square to see one failing test, its last actions, network activity and three attempts. Switch between the model and the rule set to see how each grouped the failures. Select **Injected faults** to compare with the answer key.

## Does asking for logs in steps help?

[Try 13 real CI failures](https://trittton.github.io/ai-test-failure-investigator/ci.html) · [Check the method](ci/README.md)

A connection reset looked like a bug in an HTTP client. Both model runs blamed the client. The maintainers changed how their tests shared ports. You can compare the failed check, each model answer and the upstream fix.

We used the same Sonnet model twice per incident. In one run it chose which parts of the failed job log to open. In the other it read all selected excerpts in one request.

| Method | Correct category | Wrong | Unresolved | Total model time |
| --- | ---: | ---: | ---: | ---: |
| Agent | 9 | 2 | 2 | 126 s |
| All excerpts at once | 9 | 2 | 2 | 59 s |

The agent took longer and did not improve the total score on these short excerpts. The two methods disagreed on which cases to leave open. This comparison uses logs from 13 separate jobs, including one from this project, with no browser trace attached.

## Can an agent choose which evidence to inspect?

[Step through the trace investigation](https://trittton.github.io/ai-test-failure-investigator/trace.html) · [Compare all four methods](https://trittton.github.io/ai-test-failure-investigator/trace.html#comparison) · [Run the agent](trace/README.md)

A checkout test timed out. The agent asked for the screen, page structure, actions and network history. The address confirmation showed two identical choices. The agent suspected an unnecessary dialog and suggested checking the address validation rules.

| Known synthetic cases | Rules | Text | Text + screenshots | Agent with trace tools |
| --- | ---: | ---: | ---: | ---: |
| 8 visually ambiguous cases | 3 | 0 | 6 | 7 |
| 15 shop faults behind 29 failures | 12 | 15 | 15 | 15 |

The agent left one case unresolved. One correct answer required a JSON formatting retry. On the matched set, the agent used 96 seconds of cumulative model time against 46 for the screenshot run. On the shop suite it requested only one screenshot and grouped all 29 histories correctly. Each method has a single recording on these cases.

## When does a screenshot help?

[Compare the screenshots](https://trittton.github.io/ai-test-failure-investigator/vision.html) · [Browse 13 real CI incidents](https://trittton.github.io/ai-test-failure-investigator/vision.html#incidents) · [Reproduce v1.3](vision/README.md)

A test expects $128 and sees $140. One invoice shows free shipping and a bad total. The other shows a $12 delivery charge the test missed. Both produce the same error.

| Correct cause categories | Revised rules | Sonnet with text | Sonnet with text and screenshots |
| --- | ---: | ---: | ---: |
| 4 matched pairs designed to need visual context | 3/8 | 0/8 | 6/8 |
| 15 previously published shop faults | 12/15 | 15/15 | 15/15 |

The text model abstained on all four distinct prompts. Each answer applies to both cases in its pair. With images, one prediction was wrong and one was uncertain. These are single recordings on synthetic examples. The [GitHub Actions archive](incidents/README.md) tracks public failures and fixes separately.

## Library bug or a bad test?

[Inspect the 12 public fixes and 12 faulty tests](https://trittton.github.io/ai-test-failure-investigator/field.html) · [Reproduce the v1.2 experiment](field/README.md)

A formatting check can fail because a dependency changed or because the test expected the wrong output. Each of seven projects contributes a published fix. We ran two examples per fix on both releases and gave the investigator one failure at a time.

| New cases | Classified as product | Classified as test | Abstained |
| --- | ---: | ---: | ---: |
| 12 upstream bugs | 9 | 1 | 2 |
| 12 deliberately incorrect expectations | 0 | 11 | 1 |

The revised rules labelled every symptom as a product defect. They matched all 12 library cases and missed every incorrect expectation. The table shows one Sonnet answer per symptom. These examples are public and could have appeared in training.

[Does seeing other incidents help?](https://trittton.github.io/ai-test-failure-investigator/field.html#isolation) The booking experiment yielded 24, 23 and 24 correct classifications out of 24 known cases in pooled runs. With a fresh session per fault pair, the results were 19, 20 and 21. Every miss in the isolated runs was an abstention. The inputs and responses are available for inspection.

The text experiments through v1.2 cover **76 distinct cases**. Fifty controlled faults, fourteen upstream reproductions and twelve intentionally incorrect tests are counted separately. Repeats and additional examples do not increase that count.

## What changes when evidence goes missing?

[Open the v1.1 challenge](https://trittton.github.io/ai-test-failure-investigator/challenge.html) · [Reproduce the measurements](challenge/README.md)

A profile name reverted after a reload. With the test code, the model spotted a missing click on Save. With the code and recorded steps removed, it blamed the application. The two diagnoses and the actual failure are available in case 19.

The first two releases cover 52 cases in three separate sets. The original shop has 22 controlled faults. A booking app adds 28 controlled cases, with two faults enabled together. Two more cases reproduce published regressions in [Day.js](https://github.com/iamkun/dayjs/issues/3015) and [date-fns](https://github.com/date-fns/date-fns/issues/3614) against released packages. The two library probes are reported separately.

| Booking app | Category correct, known cases | Answered unknown, ambiguous cases | Grouping F1 |
| --- | ---: | ---: | ---: |
| Original rules | 13/24 | 0/4 | 0.43 |
| Revised rules | 13/24 | 2/4 | 0.62 |
| Sonnet, full evidence, three runs | 24, 23, 24 of 24 | 4/4 each | 1.00 each |
| Sonnet, no code or steps | 20/24 | 4/4 | 0.92 |
| Sonnet, no network list | 23/24 | 4/4 | 0.88 |
| Sonnet, no console or stack | 23/24 | 4/4 | 0.97 |

Each reduced input was tested once. The model saw all 48 symptom histories together. Related examples can give clues, the cases are synthetic, and these observations cannot predict performance on another project.

## Original shop experiment

A local shop ran 19 Chromium checks against each of 22 deliberately introduced defects. Each check ran three times in a fresh context. Some defects break several tests. A flaky result can have any cause, so the interface shows the observed pass/fail history separately.

| Dataset | Investigator | Faults classified correctly | Grouping F1 | Time for the batch |
| --- | --- | ---: | ---: | ---: |
| Evaluation | Rules | 9/15 | 80% | 4.42 ms |
| Evaluation | Claude Sonnet | 15/15 | 100% | 27.7 s |
| Development | Rules | 7/7 | 55% | 5.73 ms |
| Development | Claude Sonnet | 5/7 | 100% | 20.8 s |

The evaluation covers five product defects, five faulty tests and five environment failures. The model grouped all 29 failing test histories correctly in this run. On development data, it grouped the symptoms correctly but returned **unknown** for two causes. For instance, a successful login followed by a missing element could indicate an outdated selector or a rendering bug.

**Scope of the result.** This is one recorded run on a small synthetic shop. One evaluation defect moves classification accuracy by 6.7 percentage points. The score checks the cause category and group membership. It does not grade the wording of a hypothesis, the correctness of a suggested next check, or generalization to real CI incidents.

## Replay offline

Open [docs/index.html](docs/index.html) from a local checkout, or use the hosted demo. The page reads saved responses. It makes no inference requests and needs no credentials.

With Node.js 22+:

```sh
npm ci
npx playwright install chromium
npm test
npm run verify
npm run replay
```

The verifier independently counts correctly classified defects and test pairs, checks control runs and checks the published report against the saved data. Replay rebuilds [results.js](docs/results.js) without contacting a model.

## Reproduce the browser failures

```sh
npx playwright install chromium
npm run collect -- dev work/dev
npm run collect -- eval work/eval
node tools/diagnose.mjs work/eval/evidence.json rules > work/rules.json
node tools/score-run.mjs work/eval/evidence.json work/eval/key.json work/rules.json
node tools/check-demo.mjs
```

The [lab](lab/README.md) serves an in-memory shop through Playwright routing. The first five development cases recreate fault patterns from [my shop automation suite](https://github.com/Trittton/web-e2e-playwright-ts). This smaller shop adds test-code and infrastructure faults without requiring Docker. All identities and form values are synthetic. New captures can vary in timing, request order and browser messages. Use fresh output directories.

## Run a model yourself

The live adapter accepts an OpenAI-compatible chat completions endpoint. Set **INVESTIGATOR_MODEL** to a model available on your machine. The default endpoint is `http://127.0.0.1:11434/v1`. For another provider, set **INVESTIGATOR_BASE_URL** to its API base, including the version prefix, and **INVESTIGATOR_API_KEY** in your environment if required. Send only data you are willing to share with that provider. A hosted model may charge for usage.

```sh
node tools/diagnose.mjs records/eval/evidence.json prompt
node tools/diagnose.mjs records/eval/evidence.json live > work/answer.json
node tools/score-run.mjs records/eval/evidence.json records/eval/key.json work/answer.json
```

Create the `work` directory first if you skipped collection. The model must return strict JSON covering every item once. The validator rejects missing, duplicated or invented IDs. A different model can produce a different result.

## How to audit the original shop comparison

1. **Capture.** Clean controls passed in both splits. The two collections ran 114 control attempts and 1,254 attempts with a fault enabled. [Development checks](records/dev/checks.json) and [evaluation checks](records/eval/checks.json) record the outcomes.
2. **Separate.** Keep all symptoms of each defect together. The investigator sees opaque IDs and the same shuffled evidence as the rules. Only the scorer and the replay interface read the key. Test names, browser observations and recorded calls are visible. Fault switches and run-directory names are excluded.
3. **Record.** Freeze the prompt, rules and scorer. Run one fresh Claude Code session per split, with tools disabled and only the evidence prompt in the user message. The [development](records/dev/run.json) and [evaluation](records/eval/run.json) records include the reported model ID, system instruction, exact parsed responses and hashes. The recorded model used a subscription. No per-request dollar cost was measured. Rules ran locally. Timing includes CLI startup and inference for the model, and just local computation for the rules. It excludes browser collection.
4. **Score.** A defect counts as correctly classified only when all its symptoms receive the right cause. Pairwise F1 measures whether pairs of tests that share a fault were grouped together. See [the definitions](core/README.md). These cases are now public. Future comparisons on them should be reported separately from fresh unseen examples.

For optional image input, see the [screenshot adapter](vision/README.md#live-input). For selective evidence access, see the [trace agent](trace/README.md).
