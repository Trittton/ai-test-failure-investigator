import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const url = process.argv[2] || new URL('../docs/trace.html',import.meta.url).href;
const browser = await chromium.launch();
const errors = [];
try {
  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{ if(m.type()==='error')errors.push(m.text()); });
    if (url.startsWith('file:')) await page.route(/^https?:/,r=>{ errors.push('External request');return r.abort(); });
    const key = name => page.locator('[data-key="'+name+'"]');
    const fits = () => page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth);
    await page.goto(url);
    assert.deepEqual(errors,[]);
    assert(await page.locator('#notice').isHidden());
    assert.match(await key('row-pairs-agent').innerText(),/7 \/ 8/);
    assert.match(await key('row-shop-agent').innerText(),/15 \/ 15/);
    await key('restart').click();
    assert.equal(await page.locator('.call').count(),0);
    await key('next-step').click();
    await key('shot-0').click();
    assert(await page.locator('#lightbox').isVisible());
    await page.keyboard.press('Escape');
    await key('all-steps').click();
    let requests=0, screens=0;
    for (let n=0;n<8;n++) {
      if(n) await key('all-steps').click();
      requests += await page.locator('.call').count();
      screens += await page.locator('.call img').evaluateAll(async list=>{
        await Promise.all(list.map(i=>i.decode()));
        return list.length;
      });
      assert(await fits(),'Overflow on a paired example');
      await key('next-example').click();
    }
    assert.equal(requests,31);
    assert.equal(screens,6);
    await key('set-shop').click();
    await key('all-steps').click();
    assert.equal(await page.locator('.call').count(),9);
    await page.locator('.call img').evaluate(img=>img.decode());
    let members=0;
    for(let i=1;i<=15;i++){
      await key('group-'+i).click();
      const buttons = page.locator('.members button');
      const count = await buttons.count();
      members += count;
      for(let j=0;j<count;j++){
        await buttons.nth(j).click();
        assert.equal(await buttons.nth(j).getAttribute('aria-pressed'),'true');
      }
      assert(await fits(),'Overflow in shop group '+i);
    }
    assert.equal(members,29);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width+'px: all 40 tool results, 7 images and 29 shop histories checked');
  }
} finally { await browser.close(); }
