import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const browser = await chromium.launch();
const home = process.argv[2] || new URL('../docs/index.html', import.meta.url).href;
const url = new URL('shop.html',home).href;
const offline = url.startsWith('file:');
const failures = [];
try {
  for (const width of [1440,390]) {
    const page = await browser.newPage({ viewport: { width, height: 980 } });
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => failures.push(e.name));
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text().slice(0,100)); });
    if (offline) await page.route(/^https?:/, route => { failures.push('External request'); return route.abort(); });
    await page.emulateMedia({reducedMotion:'reduce'}); await page.goto(url);
    const count = selector => page.locator(selector).count();
    const click = selector => page.locator(selector).first().click();
    assert(await page.locator('#app').isVisible(), failures.join(', '));
    if(process.env.CAPTURE_DEMO){
      mkdirSync('work', {recursive:true});
      await page.screenshot({path:'work/demo-'+width+'.png',fullPage:true});
    }
    for(const split of ['eval','dev']) {
      await click('[data-split='+split+']');
      const [items,groups,faults] = await page.evaluate(s => {
        const d = window.REPLAY[s];return [d.bundle.items.length,d.models.map(m=>m.response.groups.length),d.key.cases.length];
      },split);
      assert.equal(await count('#map .tile'),items);
      assert.equal(faults,split==='dev'?7:15);
      for (const model of [0,1]) {
        await click('[data-key=model'+model+']');
        await click('[data-view=model]');
        assert.equal(await count('#map .cluster'),groups[model]);
        await click('#map .tile');
        assert(await page.locator('#detail').isVisible());
        await click('[data-view=truth]');
        assert.equal(await count('#map .cluster'),faults);
        await click('[data-key=cause-product]');
        assert.equal(await count('#list li'),5);
        await click('[data-key=cause-all]');
        await page.fill('#search','no-case-shall-match-007');
        assert.equal(await count('#list li'),0);
        await page.fill('#search','');
        await click('#mismatch');
        await click('#mismatch');
        assert.equal(await count('#list li'),faults);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'Page exceeds viewport');
      }
    }
    // Every shortcut must override stale filters and open the exact recorded symptom.
    await click('[data-split=dev]');
    await click('[data-view=truth]');
    await page.fill('#search','no-case-shall-match-007');
    assert.equal(await count('[data-open]'),12);
    for(const shortcut of await page.locator('[data-open]').all()) {
      const expected = await shortcut.evaluate(btn => {
        const run=window.REPLAY.eval;
        const item=run.bundle.items.find(i=>i.id===btn.dataset.item);
        const model=run.models.find(m=>m.kind===btn.dataset.open);
        const group=model.response.groups.find(g=>g.ids.includes(item.id));
        return {item, group, inCart:!!btn.closest('.checks'), label:btn.textContent, kind:btn.dataset.open};
      });
      if(expected.inCart) {
        assert.equal(expected.label,expected.item.title);
        assert.equal(expected.group.ids.length,7);
        assert(expected.item.network.some(line=>line.includes('/cart.js -> net::ERR_CONNECTION_RESET')));
      }
      if(expected.kind==='rules') assert.equal(expected.group.ids.length,3);
      await shortcut.click();
      assert.equal(await page.locator('#detail h5').textContent(),expected.item.title);
      assert.equal(await page.locator('#detail pre.err').textContent(),expected.item.error);
      assert((await page.locator('#detail').textContent()).includes(expected.group.hypothesis));
      assert.equal(await page.locator('#search').inputValue(),'');
    }
    await page.locator('.allmetrics summary').click();
    assert.equal(await count('#table tbody tr'),4);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    console.log('Replay controls OK at',width);
    await page.close();
  }
  assert.deepEqual(failures,[]);
} finally { await browser.close(); }
