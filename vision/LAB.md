# Visual lab

A small benchmark for one question: can an investigator use a screenshot to tell a product defect from a test defect when the text evidence cannot?

This file describes the answers. Do not give it, `key.json` or the lab source to the model under evaluation.

## Run

```
node vision/lab.mjs <output-directory>
```

It needs the repository's Playwright development dependency and its Chromium. Pages are built with `setContent`, and any request is aborted and counted.

## Cases

Eight failures form four matched pairs. Within a pair the title, code, steps, error, stack, network, console and attempts are identical. The stored IDs differ. The evaluation replaces both with a shared ID before sending either request.

| Pair | Failing assertion | Product defect | Test defect | What has to be read from the image |
| --- | --- | --- | --- | --- |
| `place-order-reach` | button in viewport | summary card clips the button | wrong viewport assumption: the page scrolls | a truncated card versus a layout that continues below the fold |
| `address-dialog` | click, then Payment heading | dialog offers two identical addresses | skipped step: the addresses really differ | the two address blocks |
| `invoice-total` | total text | total does not match its lines | outdated expectation: express shipping was charged | the invoice arithmetic |
| `review-items` | three list items | one product is missing | wrong tab: the third product is a pre-order | the tab labels, rows and totals |

## Checks

Each case runs three times in fresh browser contexts and has to fail the same way each time. Each also has a control that has to pass three times:

- product case: the same test against the repaired page;
- test case: a corrected test against the same page.

The screenshot is taken once, at the first failure of the first attempt, at 900×560.

## Output

| File | Content |
| --- | --- |
| `evidence.json` | the bundle accepted by `validateBundle`, ordered by opaque id |
| `images/<id>.png` | the screenshot for that item |
| `key.json` | cause, summary and pair for each case |
| `checks.json` | counts and assertion results |

If any check fails, the command exits with status 1 and does not write `evidence.json` or `key.json`. Files from an earlier run stay in the directory, so use a new one for each run.

## How to evaluate

Send one item per model session, with its image. Sending both cases of a pair together lets the model compare them, which makes the task easier. The baseline shares one text response within each pair. A definite answer therefore gets one of the two cases right. An abstention gets neither.

## Limits

The shop is synthetic and the eight cases were designed by hand, with the distinction intended to be visible. A score here says little about accuracy on real test suites. Each judgement also rests on ordinary shop conventions, for example that a confirmation dialog between identical addresses is unwanted. Screenshot bytes can vary between operating systems because fonts differ.
