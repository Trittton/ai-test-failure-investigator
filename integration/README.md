# Investigate Playwright failures in GitHub Actions

Add the [composite action](../action.yml) after your tests. It turns one Playwright JSON report into a job summary and two downloadable files. Each group has a possible cause, evidence, a next check and a list of affected tests. The action never retries a test, edits code, comments on pull requests or changes a test exit code.

## Add to an existing job

Use Node.js 22+ and Bash. Keep your normal dependency and browser setup. Replace the test step or use the path your JSON reporter already writes. Pin the action to a reviewed commit if your project requires immutable dependencies.

~~~yaml
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Run Playwright
        run: npx playwright test --reporter=list,json
        env:
          PLAYWRIGHT_JSON_OUTPUT_NAME: results.json
      - name: Investigate failures
        if: ${{ !cancelled() && hashFiles('results.json') != '' }}
        uses: Trittton/ai-test-failure-investigator@v1.6.0
        with:
          report: results.json
      - uses: actions/upload-artifact@v4
        if: ${{ !cancelled() && hashFiles('investigator-report/report.json') != '' }}
        with:
          name: investigation-${{ github.run_attempt }}
          path: |
            investigator-report/report.md
            investigator-report/report.json
          retention-days: 7
~~~

Open the Actions run summary for the diagnosis. Download the artifact for structured groups and the tools the agent chose. Give each matrix job a unique artifact name, for example by including the project or shard. If the test runner exits before creating JSON, the example skips the action. An explicitly supplied invalid report fails the action.

## Select an engine

| mode | What it reads | Calls |
| --- | --- | --- |
| rules (default) | Local patterns in the report | None |
| model | The prepared text bundle in one request | One |
| agent | An overview, then selected error messages, stacks, code snippets, test steps or stdout/stderr | Up to three inspection rounds and one final answer, with at most one syntax repair |

The [example workflow](../.github/workflows/investigate.yml) runs a healthy checkout on push and pull request. To run a live investigation here, open [Playwright failure investigation](https://github.com/Trittton/ai-test-failure-investigator/actions/workflows/investigate.yml), choose **Run workflow**, leave the fault enabled and select **agent**. A red test step is expected. The summary and artifact should still appear. With the fault disabled, both tests should pass and the engine should be **none**.

The example starts [Qwen2.5 1.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) on the runner after a failed test on main or a manual run. The [startup script](../examples/playwright/local-model.sh) downloads approximately 1.1 GB of weights and llama.cpp, checks both SHA-256 digests and binds the server to loopback. No paid inference API or personal Claude login is involved. Runner time and artifact storage still count toward your GitHub plan. Pull requests use offline rules. A model startup failure is disclosed in the summary.

For your own trusted job with an already running OpenAI-compatible server, set the following inputs. The server must support chat completions and the selected model. Use **structured** only if it supports JSON Schema. This setting gives the agent one tool round followed by a final diagnosis, which limits the work for small models.

~~~yaml
with:
  report: results.json
  mode: agent
  model: local-qwen
  base-url: http://127.0.0.1:8080/v1
  structured: 'true'
  output-dir: investigator-report
~~~

For a trusted remote provider, specify its HTTPS base URL, model ID and a dedicated **api-key** through an Actions secret. Only opt in after reviewing which report fields may leave the runner. Never give a key or a write token to untrusted pull request code. The action does not automatically read a provider key. A remote endpoint may charge for use.

## Two recorded runs

Both runs used Chromium, one passing control and one checkout test that failed twice. The injected defect was in the simulated application. The red status comes from Playwright. Both investigation steps ran the local agent and uploaded reports.

| What changed | Agent result | Evidence |
| --- | --- | --- |
| [Assertion only](https://github.com/Trittton/ai-test-failure-investigator/actions/runs/51986489540) | **Test**, incorrect. The agent quoted the expected total and locator. | [Saved JSON](../examples/playwright/reports/assertion.json) |
| [Visible receipt rows added to the assertion](https://github.com/Trittton/ai-test-failure-investigator/actions/runs/51986777102) | **Product**, correct. The agent quoted the $128 subtotal, free shipping and $140 total. | [Saved JSON](../examples/playwright/reports/receipt.json) |

We also revised the final instruction to ask for independent observations and allow uncertainty. These two examples demonstrate the integration. They cannot establish which change helped or measure model accuracy. The suggested next check in the second run remains generic. These runs are separate from the [20 public CI incidents](../ci/README.md) and the [Sonnet browser experiments](../trace/README.md).

## An external Playwright suite

[web-e2e-playwright-ts](https://github.com/Trittton/web-e2e-playwright-ts#failure-triage-in-ci) uses the released v1.6.0 action pinned by commit. The regular job runs API tests and browser checks against OWASP Juice Shop. It keeps its HTML report separate from the investigation artifact. A clean run with 39 passing tests used no model.

In a separate job, a [network fixture](https://github.com/Trittton/web-e2e-playwright-ts/blob/7f527e5/src/faults.ts) changed the returned delivery price to zero. The customer selected a shipping option priced at 0.99¤. The review displayed 0.00¤. The selector resolved, and the same mismatch occurred on retry.

| Run | Evidence in the failure | Result |
| --- | --- | --- |
| [First](https://github.com/Trittton/web-e2e-playwright-ts/actions/runs/51989614779/job/160744561752) | Expected 0.99¤, received 0.00¤ | [Qwen blamed the test](../examples/juice-shop/assertion.json) |
| [Second](https://github.com/Trittton/web-e2e-playwright-ts/actions/runs/51990155065/job/160746300905) | Also included the 0.99¤ visible on the previous screen | [Qwen blamed the test or selector](../examples/juice-shop/selection.json) |

Both investigations read the error text. Neither proposed comparing the selected fee with the response used by the review page. That would be our next check. A successful demonstration job confirms the intended mismatch and a live agent response. It does not grade the diagnosis. We exclude these two controlled runs from the 20 historical failures.

## What the action can see

- The [adapter](playwright.mjs) walks nested suites and projects. It keeps the last unexpected attempt as evidence, records up to 20 attempt outcomes and flags tests that passed on retry. Expected failures count as expected. Runner errors are separate. Attachments, screenshots and trace archives are ignored. The text tools cannot browse the repository or query a live browser.
- Only a report inside the workspace up to 20 MiB is accepted. At most 200 failed or flaky tests plus ten global errors enter triage. Larger selections are marked. Beyond 25 items or 120,000 characters in the prepared bundle, the whole selection uses rules. The summary shows at most 30 groups. See report.json for the full selection.
- **engine**, **requested-mode**, **fallback**, **outcome**, test counts, group count and output paths are [step outputs](../action.yml). Check **engine** to see whether inference succeeded. A timeout, malformed answer, unavailable endpoint or invalid configuration normally produces a labelled rules fallback. A fallback can follow an attempted provider request. For a clean report the engine is **none**.
- Strings are bounded and common credential formats are masked. Treat all report text and model answers as untrusted. Redaction is best effort. Test titles, paths, source excerpts, error messages and console output can contain private data. Keep sensitive data out of test reports and review artifact access. No model is needed for the offline tests.

Run the action tests with `node --test test/action.test.mjs`. The [benchmark workflow](../.github/workflows/check.yml) separately verifies the expected failure, retries, successful control and offline summary from a fresh Playwright run.
