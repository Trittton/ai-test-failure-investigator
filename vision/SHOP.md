# Shop screenshots

Optional screenshots of the synthetic [fault lab](../lab/README.md) shop, one for each evidence item. All pages and data are made up and served by Playwright routing; no real site is visited or captured.

## Capture

Needs Node 22 or newer. From the repository root:

```
npm ci
npx playwright install chromium
node lab/collect.mjs eval work/eval-screens --screens
```

The flag goes after the output directory. It also works with the `dev` split. Use a new or empty output directory.

## Output

`evidence.json`, `key.json` and `checks.json` are written as usual, plus `images/<item id>.png`.

- Each image is a lossless PNG of the 900x560 viewport in headless Chromium, not of the full page.
- One item is one test under one fault. Its image and its text come from the same attempt: the first failing one of the 3.
- The image is taken when the failure is caught, with animations disabled and a 5 second timeout. It can differ from the page at the moment of an earlier failed read if the page changed in between.
- `evidence.json` holds no image paths. Match an image to its item by `id`.

## Behaviour

- Without `--screens`, no screenshots are taken and the viewport is Playwright's default.
- With `--screens`, the viewport is 900x560 for both control and fault runs. Passing runs have no image.
- If validation fails, no images are written. Images from an earlier run in the same directory are not removed.
- If a screenshot itself fails, the command stops with an error and writes no output files.

## Reproducibility

The shop, faults, item ids and ordering are deterministic. The Playwright version is pinned in `package.json`, which also fixes the Chromium build. PNG bytes are not guaranteed to match between operating systems or machines, since fonts and rendering differ, so compare images visually rather than by hash.

The original `records/eval/` predates screenshot collection. The last three network events can vary in order. Both v1.3 arms use the same new `records/vision/shop/evidence.json`.

Screenshots show the page only, which is model input of the same kind as `evidence.json`. Keep `key.json` out of model input.
