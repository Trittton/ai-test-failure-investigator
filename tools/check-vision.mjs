import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const incidentCount = JSON.parse(readFileSync(new URL('../incidents/records.json',import.meta.url))).length;
const url = process.argv[2] || new URL('../docs/vision.html',import.meta.url).href;
const browser = await chromium.launch();
const errors = [];
try {
  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{ if (m.type()==='error') errors.push(m.text()); });
    if (url.startsWith('file:')) await page.route(/^https?:/,route=>{ errors.push('External request'); return route.abort(); });
    const key = name => page.locator('[data-key="'+name+'"]');
    const fits = () => page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth);
    await page.goto(url);
    assert.deepEqual(errors,[]);
    assert(await page.locator('#notice').isHidden());
    assert.match(await page.locator('.stage h2').innerText(),/invoice/);
    if (process.env.CAPTURE_DEMO) await page.screenshot({path:'work/v13/final'+width+'.png'});
    const visited = new Set();
    for (const [set,count,results] of [['pairs',4,['0 / 8','6 / 8']],['shop',29,['15 / 15','15 / 15']]]) {
      await key('set-'+set).click();
      assert.deepEqual(await page.locator('.tally b').allTextContents(),results);
      assert.equal(await key('jump').locator('option').count(),count);
      for (let i=0;i<count;i++) {
        const shots = page.locator('.stage .shot img');
        assert.equal(await shots.count(),set==='pairs'?2:1);
        for (const src of await shots.evaluateAll(images=>Promise.all(images.map(async img=>{
          await img.decode();
          if(img.naturalWidth!==900 || img.naturalHeight!==560) throw Error('Bad dimensions');
          return img.src;
        })))) visited.add(src);
        assert(await fits(),'Overflow at '+width);
        if (!i) {
          await page.locator('.stage .shot').first().click();
          assert(await page.locator('#lightbox').isVisible());
          await page.keyboard.press('Escape');
          assert(await page.locator('#lightbox').isHidden());
        }
        await key('next').click();
      }
    }
    assert.equal(visited.size,37);
    await key('changed').check();
    await key('clear').click();
    await key('allgroups').click();
    assert(await fits());
    await page.locator('a[href="#incidents"]').click();
    assert.equal(await page.locator('.incident').count(),incidentCount);
    assert.equal(await page.locator('.incident a[href*="/actions/runs/"]').count(),2*incidentCount);
    assert.equal(await page.locator('.incident a[href*="/commit/"]').count(),incidentCount);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width+'px: all 37 screenshots, scores, navigation and '+incidentCount+' incident cards checked');
  }
} finally { await browser.close(); }
