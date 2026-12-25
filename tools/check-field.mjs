import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch();
const url=process.argv[2]||new URL('../docs/field.html',import.meta.url).href;
const errors=[];
try {
 for(const width of [1440,390]) {
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  if(url.startsWith('file:')) await page.route(/^https?:/,route=>{errors.push('External request');return route.abort()});
  await page.goto(url);
  assert.deepEqual(errors,[]);
  const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
  if(process.env.CAPTURE_DEMO) await page.screenshot({path:'work/field-'+width+'.png'});
  assert(await fits(),'Page wider than '+width);
  const cases=await page.evaluate(()=>window.FIELD.cases);
  const count=async()=>await page.locator('#list li').count();
  assert.equal(await count(),12);
  for(const [i,view] of ['real','control'].entries()){
    await page.locator('.story button').nth(i).click();
    assert.equal(await page.locator('#detail [aria-pressed=true]').getAttribute('data-view'),view);
    assert.equal(await page.locator('#list [aria-current=true]').getAttribute('data-id'),'hangul');
  }
  for(const c of cases){
    await page.locator('[data-id="'+c.id+'"]').click();
    const detail=page.locator('#detail');
    assert.equal(await detail.locator('a').first().getAttribute('href'),c.issue);
    for(const view of ['real','control']){
      await detail.locator('[data-view='+view+']').click();
      const example=view==='real'?c.checks[0]:c.control;
      assert.equal(await detail.locator('pre code').first().textContent(),example.code);
      assert((await detail.locator('.answer').textContent()).includes(c[view+'Answer'].hypothesis));
      assert(await fits(),c.id+' '+view+' layout at '+width);
    }
  }
  await page.locator('#mistakes').check();
  assert.equal(await count(),cases.filter(c=>c.realAnswer.cause!=='product'||c.controlAnswer.cause!=='test').length);
  await page.locator('#miss').click();
  assert.equal(await count(),12);
  assert.equal(await page.locator('#list [aria-current=true]').getAttribute('data-id'),'portuguese');
  await page.locator('#iso-root summary').click();
  assert.equal(await page.locator('.allrows tbody tr').count(),28);
  assert(await fits());
  console.log('Library cases and isolation OK at',width);
  await page.close();
 }
 assert.deepEqual(errors,[]);
} finally {await browser.close()}
