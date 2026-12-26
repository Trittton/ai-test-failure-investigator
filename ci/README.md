# A failed check, two ways to read the log

[Explore the cases](https://trittton.github.io/ai-test-failure-investigator/ci.html) · [Inspect the inputs](../records/ci/inputs.json) · [Review the recordings](../records/ci/runs.json)

Can a model improve its diagnosis by requesting specific evidence instead of reading all selected log lines at once? On 20 selected public GitHub Actions failures the agent matched 14 reference labels in 199 seconds, compared with 12 in 96 seconds for a single request per job. The original 13 are unchanged. The apparent difference depends on two debatable labels.

| Sample | Agent correct / wrong / unknown | Direct correct / wrong / unknown |
| --- | --- | --- |
| Original seven | 6 / 1 / 0 | 6 / 1 / 0 |
| Six v1.5 additions | 3 / 1 / 2 | 3 / 1 / 2 |
| Baseline subtotal | 9 / 2 / 2 | 9 / 2 / 2 |
| Seven v1.7 additions | 5 / 2 / 0 | 3 / 4 / 0 |
| **All 20** | **14 / 4 / 2** | **12 / 6 / 2** |

The agent committed to the right category for the missing library in the Python driver image. The direct run left it open. The reverse happened for jQuery's Chrome feature test. Both blamed the client in [Got](https://trittton.github.io/ai-test-failure-investigator/ci.html#got-redirect-reuse) and the document in [Django](https://trittton.github.io/ai-test-failure-investigator/ci.html#django-docs-lint). In both cases the later patch changed the checking setup.

## Label sensitivity

Both methods found the malformed Python version in [wheel](https://trittton.github.io/ai-test-failure-investigator/ci.html#wheel-pypy-matrix). The agent classified this as infrastructure, our reference, because Python setup failed. The direct answer called it product code because the typo was in a tracked workflow. In [Svelte](https://trittton.github.io/ai-test-failure-investigator/ci.html#svelte-transition-sample) the same distinction arose between a broken test fixture and a static typing violation. We used test for a change confined to the fixture and product for a compiler source change.

If only these two references change to product, the agent scores 12/20 and the direct answers 14/20. We kept the labels selected before inference. A category match alone does not measure the quality of the proposed fix. In two other cases, HTTPX and PyPA Build, both models identified the typing problem but scored a miss because the affected code was in tests.

## How the experiment works

1. **Collect.** The 20 archived failures span 17 repositories. The latest seven come from six repositories and include two different Svelte jobs. One failure happened in this project. We inspected public failed-job logs, a relevant change and a later successful job with the corresponding step. We omitted cases with inaccessible logs, apparently unrelated fixes or a test simply being skipped. This is a convenience sample.
2. **Prepare.** We selected short excerpts around a reported error and the runner setup. We stripped timestamps, terminal formatting, local paths and some prefixes. The [input audit](audit.mjs) checks the schema and rejects known outcome data and common sensitive strings. Inspection and selection took place with knowledge of the changes, so selection bias is possible. Public examples may have appeared in model training.
3. **Run.** Each case is isolated. The direct request receives the step and all three lists. The agent starts with the step and an opaque ID, then requests one list per round, at most three rounds. Available tools read diagnostic lines, surrounding context and environment details. They cannot browse a repository or execute commands. This uses the [same investigation loop](../trace/agent.mjs) as the browser experiment with different evidence. No Playwright trace or screenshot is assumed to exist for these jobs.
4. **Record.** Each distinct call used claude-sonnet-5-6 at medium effort through Claude Code on a subscription with native tools disabled. The host retained the observations in each subsequent request. No model selection, answer retries or syntax repairs were needed. The 20 investigations requested 35 tool results, for 55 model calls versus 20 direct calls. Time includes launcher overhead and network delays and sums individual calls, including those run concurrently. No per-request price was measured.
5. **Compare.** The reference reflects the likely fault supported by the diff. Source typing and source lint failures count as product, faulty assertions and checking scripts as test, and missing build utilities or unavailable runtime libraries as infrastructure. Some boundaries are debatable. A passing run can include unrelated changes. We grade the category only. All 40 answers quoted at least one complete visible log line. That check does not validate the rest of the explanation.

## Reproduce

From the repository root with Node 22 or later:

~~~sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
npm run verify
npm run replay
node tools/check-ci.mjs
~~~

Verification rebuilds each prompt, checks its input hash and replays the saved decisions through the controller before joining the [reference records](../incidents/records.json). The replay makes no calls to a model. Use `node incidents/check.mjs --online` for a separate public job metadata check. GitHub may remove old logs.

## Optional new answers

Configure [your own endpoint](../README.md#run-a-model-yourself) with INVESTIGATOR_MODEL. The live adapter uses OpenAI-compatible chat completions. It sends selected public evidence to that endpoint. Providers can charge for usage. New answers can differ from these recordings.

~~~sh
node ci/live.mjs 1af693854a direct
node ci/live.mjs 1af693854a agent
~~~

Select another ID from [inputs.json](../records/ci/inputs.json). The command prints the diagnosis and requests. It does not update the public benchmark or connect to a CI service.
