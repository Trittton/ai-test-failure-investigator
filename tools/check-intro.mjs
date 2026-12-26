import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';

const home = process.argv[2] || new URL('../docs/index.html',import.meta.url).href;
const offline = home.startsWith('file:');

// CI scores counted from the raw files, not from the generated docs/ci-data.js.
const load = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
const ci = {records:load('../incidents/records.json'),links:load('../records/ci/links.json'),runs:load('../records/ci/runs.json')};
const baseline = new Set(['chromium-runner','eslint-import','flask-types','bun-diagnostic','got-redirect-reuse',
  'typescript-eslint-expression','typescript-eslint-realpath','execa-shared-input','django-docs-lint',
  'svelte-depth-argument','python-driver-library','jquery-chrome-table','java-driver-unzip']);
assert.equal(ci.links.length,ci.records.length);
assert.equal(ci.runs.length,ci.links.length*2);
// The homepage lists "All at once" first, then "Agent".
const ciScores = ['direct','agent'].map(mode => {
  const score = {correct:0,baselineCorrect:0,ms:0};
  for(const link of ci.links) {
    const record = ci.records.find(r=>r.id===link.incident);
    const found = ci.runs.filter(r=>r.id===link.id && r.mode===mode);
    assert(record && found.length===1,'Expected one record and one '+mode+' run for each link');
    const hit = JSON.parse(found[0].calls.at(-1).reply).groups[0].cause===record.cause;
    score.correct+=Number(hit);
    if(baseline.has(record.id))score.baselineCorrect+=Number(hit);
    score.ms+=found[0].calls.reduce((sum,call)=>sum+call.ms,0);
  }
  // The published baseline result: 9 of the first 13, for both methods.
  assert.equal(score.baselineCorrect,9,'Baseline CI result changed for '+mode);
  return score;
});
assert.equal(ci.records.filter(r=>baseline.has(r.id)).length,13);

const browser=await chromium.launch();
const errors=[];
try {
  for(const width of [1440,800,390,320]){
    const page=await browser.newPage({viewport:{width,height:960},deviceScaleFactor:1.5,reducedMotion:'reduce'});
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    if(offline)await page.route(/^https?:/,r=>{errors.push('External request');return r.abort();});
    const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    await page.goto(home);
    assert.deepEqual(errors,[]);
    assert(await fits());
    if(width===1440 && offline && process.env.CAPTURE_INTRO) {
      await page.locator('#example').screenshot({path:'docs/checkout-preview.png'});
    }
    assert(await page.locator('#disclosure').isVisible(),'Disclosure hidden at '+width);
    assert.match(await page.locator('#disclosure').textContent(),/edited summary of a recorded Claude Sonnet answer/);
    assert.deepEqual(await page.locator('#visual-score b').allTextContents(),['3 / 8','0 / 8','6 / 8','7 / 8']);
    assert.deepEqual(await page.locator('#ci-score b').allTextContents(),ciScores.map(s=>s.correct+' / '+ci.links.length));
    assert.deepEqual(await page.locator('#ci-score small').allTextContents(),ciScores.map(s=>(s.ms/1000).toFixed(1)+' s'));
    await page.locator('#evidence > summary').click();
    for(const [cause,id,fee,subject] of [['product','0bc3cc4a3c','Free','shop'],['test','bc779b5250','$12.00','test']]){
      await page.locator('[data-choice='+cause+']').click();
      assert.equal(await page.locator('[aria-pressed=true]').getAttribute('data-choice'),cause);
      assert.equal(await page.locator('#suspect').textContent(),'Check the '+subject+'.');
      assert.equal(await page.locator('#fee').textContent(),fee);
      assert.equal(await page.locator('#screenshot').getAttribute('href'),'frames/pairs/'+id+'.png');
      const group=JSON.parse(await page.locator('#json').textContent()).groups[0];
      assert.deepEqual(group.ids,[id]);
      assert.equal(group.cause,cause);
      assert((await page.locator('#steps > details[open] > pre').textContent()).includes(fee));
      assert.equal(await page.locator('#steps > details').count(),3);
      await page.evaluate(()=>document.querySelectorAll('details').forEach(d=>d.open=true));
      assert(await fits(),'Overflow for '+cause+' at '+width);
    }
    await page.locator('#flip').click();
    assert.equal(await page.locator('#fee').textContent(),'Free');
    const hrefs=await page.locator('a').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')));
    for(const href of hrefs) {
      if(href.startsWith('#')) assert.equal(await page.locator(href).count(),1);
      else if(offline && !href.startsWith('https:'))assert(existsSync(new URL(href,home)),href);
    }
    await page.goto(home+'#express');
    assert.equal(await page.locator('#fee').textContent(),'$12.00');
    await page.goto(home+'#workbench');
    await page.waitForURL(/shop\.html#workbench$/);
    assert.equal(await page.locator('#map .tile').count(),29);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width+'px: diagnosis, records, scores and cart link OK');
  }
  if(offline)for(const path of ['README.md','EXPERIMENTS.md','integration/README.md']){
    for(const [,target] of readFileSync(path,'utf8').matchAll(/\]\(([^)#\s]+)/g)){
      if(!target.startsWith('https:'))assert(existsSync(resolve(dirname(path),target)),target);
    }
  }
} finally {await browser.close();}
