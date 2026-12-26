import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { cases, read } from '../rag/dataset.mjs';

const url = process.argv[2] || new URL('../docs/rag.html', import.meta.url).href;
const runs = read('records/rag/runs.json');
const browser = await chromium.launch();
const errors = [];
try {
  for (const width of [1280, 360]) {
    const page = await browser.newPage({viewport:{width,height:820}});
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url + '#poetry-debug-path');
    const select = page.locator('#case-select');
    assert.equal(await select.inputValue(),'poetry-debug-path');
    assert.equal(await select.locator('option').count(),cases.length);
    const scores = {};
    for (const {record,input} of cases) {
      await select.selectOption(record.id);
      assert.equal(await page.locator('#case').getAttribute('data-case'),record.id);
      assert(await page.locator('#reference').isHidden());
      const matched = runs.some(r => r.id === input.id && r.method === 'rag');
      assert.equal(await page.locator('#history .match').count() > 0, matched);
      for (const model of ['haiku','sonnet']) {
        for (const mode of ['plain','rag','repeat']) {
          if (!matched && mode === 'repeat') continue;
          const method = matched ? mode : 'plain';
          const run = runs.find(r => r.id === input.id && r.method === method && r.model === model);
          const {cause} = JSON.parse(run.reply).groups[0];
          const key = model + '-' + mode;
          scores[key] = (scores[key] || 0) + Number(cause === record.cause);
          const card = page.locator('[data-key="answer-' + key + '"]');
          assert.equal(await card.getAttribute('data-cause'),cause);
          assert.equal(await card.getAttribute('data-reused'),String(!matched && mode === 'rag'));
        }
      }
      await page.locator('#reveal').click();
      assert(await page.locator('#reference').isVisible());
      assert.equal(await page.locator('#reference').getAttribute('data-cause'),record.cause);
      assert.equal(await page.locator('[data-key="fix-link"]').getAttribute('href'),record.source);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),record.id + ' overflow');
    }
    for (const [key,count] of Object.entries(scores)) {
      const field = key.endsWith('-repeat') ? 'repeat-' + key.split('-')[0] : 'score-' + key + '-correct';
      const text = await page.locator('[data-key="' + field + '"]').innerText();
      assert.equal(Number(text.match(/\d+/)[0]),count);
    }
    console.log(width, scores);
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
