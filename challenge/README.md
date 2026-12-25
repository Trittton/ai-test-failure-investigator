# Reproducing the v1.1 challenge

[Interactive results](https://trittton.github.io/ai-test-failure-investigator/challenge.html) · [Playwright lab](LAB.md) · [Rule design](RULES.md) · [Library regressions](UPSTREAM.md)

## Data and method

We built a separate room-booking dashboard and injected 28 faults in pairs. Each pair affects different tests. Of 1,863 browser attempts, 69 were clean controls, 828 checked faults in isolation and 966 checked paired faults. The lab rejects an unexpected pass or failure. An initial trial produced an unrelated validation timeout. The published capture used six workers, two-second assertions and a 4.8-second delay for the scripted slow response. Its [checks](../records/challenge/checks.json) match all expected failure patterns.

The original rules, [revised rules](rules.mjs) and model each receive one shuffled bundle of **48 affected test histories**. Each history has evidence from the first failure and outcomes for three attempts. The scorer sees the key separately. Investigators receive no batch identifiers or reference answers. A single batch allows comparison across cases and can simplify diagnosis. This design tests grouping across the whole collection. A separate investigation of each isolated incident could yield different results.

- The original shop data was available while designing the revised rules. The challenge was developed separately. Some fault patterns recur across both apps. The cases and answers are now public.
- The model used the v1 text prompt. Each Sonnet run used a fresh Claude Code session, medium effort, no tools and one turn on a subscription. Exact model IDs, system instructions, elapsed times, parsed answers and hashes are in the [recordings](../records/challenge/run.json). Pricing was unmetered per request. Concurrent CLI calls include startup and network time. Rule timings only cover local computation.
- Three fresh requests used identical full inputs. Each reduced input had one request. The noCode variant clears both code and steps. The noNetwork variant clears network events. The noLogs variant clears console and stack. Error messages and titles remain visible and may contain similar clues. These are exploratory observations. Run variation can affect each comparison.
- Two [upstream probes](../records/upstream/checks.json) use separate Node examples and matching published releases before and after each fix. We ran all four examples three times per version. Only failing-version observations went to the investigators. Both cases are product bugs and may be familiar to a model.

## Scoring

We score a known fault as correct when every symptom receives the injected category. Four cases have a separate, human-defined target of unknown. We count abstention only if every symptom receives unknown. An abstention on a known case counts as a miss. See [the rationale](ANSWERS.md). Other cases also allow plausible alternative explanations.

Pairwise F1 uses shared group membership across all symptoms, including ambiguous cases. A pair joined by both prediction and reference is a true positive. Wrong joins are false positives and missed links are false negatives. The explanation and suggested next step are for human review. They do not contribute to classification or grouping scores.

## Commands

From the repository root with Node 22 or later, verify all saved results without contacting a model.

```sh
npm ci
npm test
npm run verify
npx playwright install chromium
node tools/check-challenge.mjs
```

Collect fresh data into new directories. Only the standalone upstream probes need the four aliased npm packages.

```sh
node challenge/lab.mjs work/booking
npm ci --prefix challenge/upstream --ignore-scripts
node challenge/upstream.mjs work/upstream
```

Run the revised baseline, score it and print a masked model prompt. Use the same evidence and key from a single capture. The argument after the method can be full1, noCode, noNetwork or noLogs.

```sh
node tools/diagnose.mjs work/booking/evidence.json revised > work/answer.json
node tools/score-run.mjs work/booking/evidence.json work/booking/key.json work/answer.json challenge
node tools/diagnose.mjs work/booking/evidence.json prompt noNetwork
```

For a fresh model response use [the live adapter](../README.md#run-a-model-yourself) with the live method. A hosted endpoint can charge for requests. Saved answers are replayed by default. File hashes detect drift relative to the recordings. They cannot establish when a file was originally written.
