import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const url=process.argv[2]||new URL('../docs/challenge.html',import.meta.url).href;
const browser=await chromium.launch();
const errors=[];
try {
  for(const width of [1440,390]) {
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(4500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{ if(m.type()==='error') errors.push(m.text()); });
    if(url.startsWith('file:')) await page.route(/^https?:/,route=>{errors.push('External request');return route.abort()});
    await page.goto(url);
    assert.deepEqual(errors,[]);
    if(process.env.CAPTURE_DEMO) await page.screenshot({path:'work/new-'+width+'.png'});
    for(const mode of ['full1','noCode']) {
      await page.locator('[data-example='+mode+']').click();
      const detail=page.locator('#challenge-root article');
      assert.equal(await detail.locator('h5').textContent(),'a saved display name survives reload');
      assert.equal(await detail.locator('.verdict.off').count(),mode==='full1'?0:1);
    }
    const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    for(const [dataset,count,rows] of [['challenge',28,14],['upstream',2,3]]) {
      const root=page.locator('#'+dataset+'-root');
      assert.equal(await root.locator('.cases li').count(),count);
      assert.equal(await root.locator('.rows tbody tr').count(),rows);
      for(let i=0;i<rows;i++){
        await root.locator('select').selectOption({index:i});
        const row=root.locator('.rows tbody tr.active');
        assert.equal(await row.count(),1);
        assert.equal(await row.locator('button').textContent(),(await root.locator('select option:checked').textContent()).split(' · ')[0]);
        const mode=await row.locator('td').first().textContent();
        const fields=await root.locator('.field h4').allTextContents();
        assert(fields.includes('Error'));
        if(mode.startsWith('No ')) {
          assert.equal(await root.locator('.removed').count(),1);
          const omit=mode.includes('network')?/network/i:mode.includes('code')?/code|steps/i:/console|stack/i;
          assert(!fields.some(f=>omit.test(f)));
        }
        assert(await fits(),mode+' screen overflow at '+width);
      }
      await root.locator('.cases button').last().click();
      assert((await root.locator('article .eyebrow').first().textContent()).includes('Case '+count+' '));
      await root.locator('input[type=checkbox]').check();
      assert(await root.locator('.cases li').count()<=count);
      await root.locator('input[type=checkbox]').uncheck();
      assert.equal(await root.locator('.cases li').count(),count);
    }
    await page.close();
    console.log('Challenge OK at',width);
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
