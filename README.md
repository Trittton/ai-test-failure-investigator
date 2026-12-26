# AI Test Failure Investigator

When a test fails, should you check the **application**, the **test itself**, or the **environment** it ran in? This project groups failures that may share a cause, shows the evidence behind each diagnosis and suggests one check to run next.

**[Try the interactive demo](https://trittton.github.io/ai-test-failure-investigator/)** · [Use in GitHub Actions](integration/README.md) · [Follow an agent investigation](https://trittton.github.io/ai-test-failure-investigator/trace.html) · [Inspect the experiments](EXPERIMENTS.md)

### Same error, two different causes

A checkout test expects **$128**. The page shows **$140**. With free shipping, the extra $12 needs investigating. With $12 express shipping, the total adds up and the test may have missed the fee.

[![The checkout replay shows a $128 subtotal, free shipping and a $140 receipt. The investigator suggests checking the payment record.](docs/checkout-preview.png)](https://trittton.github.io/ai-test-failure-investigator/#express)

[Switch to express shipping →](https://trittton.github.io/ai-test-failure-investigator/#express) The demo replays saved answers. The short diagnosis on screen is an edited summary of a recorded Claude Sonnet answer, and the original JSON sits under the evidence on the same page. No sign-in, API key or uploads.

### Investigate your own Playwright run

The [GitHub Action](integration/README.md) reads a Playwright JSON report, groups failures and writes a suggested next check to the job summary. It works offline with rules or with a model. The test job keeps its exit status.

In two [live runs on GitHub](integration/README.md#two-recorded-runs), a small model initially blamed the test. After the report included the receipt breakdown and we revised the prompt, it identified the shop defect. Both runs used an intentionally broken sample checkout.

The action also runs in a [separate Playwright project](https://github.com/Trittton/web-e2e-playwright-ts#failure-triage-in-ci) against OWASP Juice Shop. All 39 ordinary checks passed. In a separate controlled failure, the local agent blamed the test twice. [Compare the two diagnoses with the actual fault](integration/README.md#an-external-playwright-suite).

### What would you like to investigate?

| Example | What to look for |
| --- | --- |
| [Seven failed cart checks](https://trittton.github.io/ai-test-failure-investigator/shop.html) | A coupon field, a quantity control and several totals disappear when one script fails to load. Start with the shared request. |
| [A blocked checkout](https://trittton.github.io/ai-test-failure-investigator/trace.html) | Follow the agent as it inspects a page asking the customer to choose between identical addresses. |
| [A wrong answer on Django](https://trittton.github.io/ai-test-failure-investigator/ci.html#django-docs-lint) | Both model runs blamed the document. The maintainers changed the checker. Compare the failed job with the patch. |

**[Does past incident history help?](https://trittton.github.io/ai-test-failure-investigator/rag.html)** In a separate experiment on 28 public failures, keyword search found examples for 14. Both models matched their RAG score on a second try without history. [Method and recordings](rag/README.md)

## The agent matched two more CI labels in twice the time

I compared rules, a language model reading text, the same model with screenshots and an agent that chooses which evidence to inspect. The numbers count **correct cause categories**. Each experiment asks a different question.

| Experiment | Simpler approach | Agent | Takeaway |
| --- | --- | --- | --- |
| [8 simulated failures](https://trittton.github.io/ai-test-failure-investigator/vision.html) with deliberately identical error text within each pair | Text only 0/8 (abstained on all eight inputs: four shared answers, one per pair, no incorrect guesses), with screenshots 6/8 | 7/8 | The pairs were built so that text alone could not separate them. The agent got one more case right than the screenshot run and took about twice as long. |
| [15 simulated shop faults](https://trittton.github.io/ai-test-failure-investigator/trace.html#comparison) behind 29 failures | Text only 15/15 | 15/15 | Both grouped all failures correctly. The agent requested just one screenshot. |
| [20 real GitHub Actions failures](https://trittton.github.io/ai-test-failure-investigator/ci.html) | All excerpts at once 12/20 | 14/20 | Both scored 9/13 on the first set. The two extra matches depend on [how we label ambiguous failures](ci/README.md#label-sensitivity). Total model time was 96 seconds for direct answers and 199 for the agent. |

These are small, selected samples with one recording per method in each comparison. One agent answer needed a JSON formatting retry, included in the time. Strict first-pass scoring gives 6/8 on the paired cases. Category scores do not grade explanations or measure time saved by a team.

<details>
<summary><strong>How the AI investigation works</strong></summary>

1. **Collect evidence.** [Playwright](lab/collect.mjs) records the assertion, test steps, browser messages, requests and retries. The [trace reader](trace/extract.mjs) reconstructs the final page structure from snapshot references. The public CI experiment uses curated failed-job logs without browser traces.
2. **Choose what to inspect.** Sonnet sends a structured request with an item ID, tool name and reason. A [bounded controller](trace/agent.mjs) validates the request and returns only the selected evidence. The model can ask again for up to three rounds. Browser tools read actions, the DOM, network, console and screenshots. [CI tools](ci/agent.mjs) read error lines, surrounding context and environment details.
3. **Return a diagnosis.** Each group contains the affected IDs, likely cause, hypothesis, evidence and next check. The model can answer `unknown`. The [validator](core/investigate.mjs) rejects missing, duplicate and invented IDs.
4. **Evaluate separately.** The scorer holds the answer key. A fault counts as correct only when all its symptoms get the right category. Pairwise F1 measures whether the model merged unrelated failures or split related ones. [Replay verification](trace/verify.mjs) rebuilds the requests and checks their hashes against the saved runs.

[Trace protocol](trace/README.md) · [CI methodology](ci/README.md) · [Exact model recordings](records/) · [Scoring code](challenge/protocol.mjs)

</details>

<details>
<summary><strong>Other experiments and limitations</strong></summary>

- [Remove evidence](https://trittton.github.io/ai-test-failure-investigator/challenge.html) to see what happens when test code, steps or network activity are missing.
- [Compare real library bugs and incorrect tests](https://trittton.github.io/ai-test-failure-investigator/field.html) using old and fixed package versions.
- [Inspect the effect of batching](https://trittton.github.io/ai-test-failure-investigator/field.html#isolation). Showing related failures together can make the task easier.
- [Read the full results](EXPERIMENTS.md), including the original rules baseline, development split, repeat runs, grouping metrics and limitations.

The browser lab is synthetic. Public cases could have appeared in model training. The CI inputs are short, manually selected excerpts. Neither the upstream fix nor the later successful job was included in the requests.

</details>

## Run it locally

For the recorded demo, open [docs/index.html](docs/index.html) in a browser from a local checkout. The page reads saved data and makes no inference requests.

With Node.js 22 or later, from the repository root:

~~~sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
npm run verify
npm run replay
~~~

Verification checks the saved inputs, diagnoses and scores. Replay rebuilds the demo data. To generate fresh failures in the [local shop](lab/README.md) and score the rules without a model, use a fresh output directory.

~~~sh
npm run collect -- eval work/eval
node tools/diagnose.mjs work/eval/evidence.json rules > work/rules.json
node tools/score-run.mjs work/eval/evidence.json work/eval/key.json work/rules.json
~~~

## Run a model yourself

Set `INVESTIGATOR_MODEL` to a model available on an OpenAI-compatible chat completions endpoint. The default base is `http://127.0.0.1:11434/v1`. Set `INVESTIGATOR_BASE_URL` and, if required, `INVESTIGATOR_API_KEY` for another provider. Review the data before sending it. Hosted providers may charge for use.

~~~sh
node tools/diagnose.mjs records/eval/evidence.json live
~~~

[Run with screenshots](vision/README.md#live-input) · [Run the trace agent](trace/README.md#optional-live-run) · [Investigate a public CI failure](ci/README.md#optional-new-answers)
