import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
const records = JSON.parse(readFileSync(new URL('../incidents/records.json',import.meta.url)));
const url = process.argv[2] || new URL('../docs/ci.html',import.meta.url).href;
const browser = await chromium.launch();
const errors = [];
try {
  for(const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    if(url.startsWith('file:'))await page.route(/^https?:/,r=>{errors.push('External request');return r.abort();});
    const key=name=>page.locator('[data-key="'+name+'"]');
    await page.goto(url);
    assert.deepEqual(errors,[]);
    assert(await key('notice').isHidden());
    assert.equal(await key('case-select').locator('option').count(),records.length);
    assert(await key('prev').isDisabled());
    let steps=0;
    const counts={agent:{correct:0,wrong:0,unknown:0},direct:{correct:0,wrong:0,unknown:0}};
    for(const [i,r] of records.entries()) {
      if(i)await key('next').click();
      assert.equal(await key('case').getAttribute('data-case'),r.id);
      assert.equal(await key('case-title').textContent(),r.summary);
      assert.equal(await key('fix-link').getAttribute('href'),r.source);
      for(const [side,label] of [['failed','failed-job-link'],['passed','passed-job-link']]){
        assert.equal(await key(label).getAttribute('href'),'https://github.com/'+r.repo+'/actions/runs/'+r[side].run+'/job/'+r[side].job);
      }
      for(const method of ['agent','direct'])counts[method][await key('verdict-'+method).getAttribute('data-verdict')]++;
      steps+=await key('trail').locator('li').count();
      await key('all-evidence').locator('summary').click();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+r.id);
    }
    assert(await key('next').isDisabled());
    assert.equal(steps,23);
    for(const [method,tally] of Object.entries(counts)) {
      assert.deepEqual(tally,{correct:9,wrong:2,unknown:2});
      for(const [kind,v] of Object.entries(tally))assert.equal(await key('score-'+method+'-'+kind).textContent(),String(v));
    }
    await key('prev').click();
    await key('case-select').selectOption('0');
    assert(await key('prev').isDisabled());
    await page.goto(url+'#django-docs-lint');
    await page.reload();
    assert.equal(await key('case').getAttribute('data-case'),'django-docs-lint');
    assert.deepEqual(errors,[]);
    console.log(width+'px: '+records.length+' cases, '+steps+' requests, scores, navigation and source links checked');
    await page.close();
  }
} finally { await browser.close(); }
