# Does a previous fix help diagnose a new failure?

[Open the comparison](https://trittton.github.io/ai-test-failure-investigator/rag.html) · [Inspect a Windows failure](https://trittton.github.io/ai-test-failure-investigator/rag.html#poetry-debug-path) · [Recorded answers](../records/rag/runs.json)

A test in Poetry failed when Windows tried to turn a missing executable into a path. Search found earlier errors about paths in TypeScript and Python. Both shared vocabulary with the failure. Neither described the real problem. The [patch](https://github.com/python-poetry/poetry/commit/2e93494ad70562b26bb822dc6d48e6227f42a625) narrowed a mock so it stopped affecting other code.

**The first comparison looked promising. A second attempt without history matched both scores.** The current evidence leaves the value of retrieval unresolved. The GitHub Action keeps its existing behavior.

## Results

28 failed GitHub Actions jobs across 20 repositories. Only 14 had eligible matches. The table compares independent calls on those same 14 inputs. Each cell counts answers that match the reference category.

| Model | Log only | Log + retrieved history | Same log again, no history |
| --- | ---: | ---: | ---: |
| Claude Haiku 5.5 | 9/14 | 12/14 | 12/14 |
| Claude Sonnet 5.6 | 10/14 | 11/14 | 11/14 |

The repeat was added **after** the first comparison to check sensitivity to sampling. Haiku got the [Redux](https://trittton.github.io/ai-test-failure-investigator/rag.html#redux-vitest-import) and Poetry examples right with history and missed them on repeat. The opposite happened for [mypy](https://trittton.github.io/ai-test-failure-investigator/rag.html#mypy-daemon-lock) and [pydantic-settings](https://trittton.github.io/ai-test-failure-investigator/rag.html#settings-case). Equal totals can hide different errors.

Across all 28 cases, Haiku scored 16 without history and 19 with retrieval enabled. Sonnet scored 20 and 21. When search returned nothing, the replay reused the original answer exactly. Those 14 cases contribute no information about the effect of retrieved context.

## How the experiment works

1. **Collect the evidence.** Keep the [previous 20 cases](../incidents/records.json) intact and add [eight more](../records/rag/extra.json). Each links a failed job, a later passing check and a patch. Human-selected excerpts include a step, diagnostic lines, surrounding context and environment. Models see an opaque ID and these excerpts. The reference label and target fix stay outside the prompt.
2. **Rebuild the history for each query.** Only use other repositories whose passing job finished before the failed job started. [Completion timestamps](../records/rag/resolved.json) supplement the original job start times. Exclude the same ID and collapse duplicate diagnostics after folding case, whitespace and digits. Apply the filters before computing term frequencies.
3. **Retrieve.** [BM25](retrieve.mjs) ranks failures by keywords in the step, diagnostic and context. It gives rarer words more weight and accounts for document length (k1 = 1.2, b = 0.75). Require two distinct shared terms, including one shared between diagnostics. English tokenization, stop words and a tiny archive can all lead to poor matches.
4. **Generate.** Append up to two retrieved examples to the [same one-shot prompt](../ci/agent.mjs). Each carries an opaque ID, up to two 200-character diagnostic excerpts and up to 300 characters of human-written fix summary. The model must cite the current log. This is lexical retrieval-augmented generation. It uses no embedding service or vector database.
5. **Check.** The [replay](verify.mjs) rebuilds the prompts, checks their hashes and verifies each structured response and at least one current log citation. A citation proves that a line was quoted. It cannot establish that the explanation is correct.

The recordings came from separate Claude Code calls at medium effort, with no tools or conversation history. The initial requests were interleaved. Each model made 28 baseline calls, 14 calls with retrieved history and 14 extra baseline calls, for **112 calls** overall. The same [system message](../trace/protocol.mjs) was used throughout. Durations include CLI startup and network time under concurrent load. Offline replay verifies recorded outputs. Fresh generations can vary.

### Limits

- The sample is selected, with 16 test, 8 product and 4 infrastructure labels. Always choosing test scores 16/28. Unknown earns no point. The score ignores the quality of the explanation and next step.
- A patch and a green run support a label without proving causality. For example, we counted the Redux Vitest configuration as part of the test harness and the NetworkX stubs as the project's product. Some judgments are debatable.
- The timestamps check when the fix existed. The archive and summaries were assembled retrospectively. Public code may also have appeared in model training. The experiment measures cross-project matches only.
- To decide whether to enable retrieval, collect more independently labelled failures, predefine repeated trials and compare with randomly chosen eligible examples as a control.

## Try it locally

From the repository root, after installing the project dependencies, run the following commands offline.

~~~sh
node rag/verify.mjs
node rag/live.mjs rag/query.json rag/history.json
node tools/check-rag.mjs
~~~

The second command previews the Poetry example with a two-record archive. Scores depend on archive size. The full experiment uses [all eligible cases](dataset.mjs). Use the same JSON shapes for your own query and history. Supply consistent owner/repository names, timestamps with time zones and distinct ten-character lowercase hexadecimal IDs.

For a new answer, configure an OpenAI-compatible endpoint using [the model settings](../README.md#run-a-model-yourself) and add `--live` to the preview command. This sends the current excerpts and selected context to that endpoint. Inspect and redact your files first. The live client is separate from the recorded Claude Code runs. The public demo only reads saved results.
