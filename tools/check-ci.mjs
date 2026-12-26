import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';

// The expected numbers are counted here from the raw files. Neither ci/verify.mjs nor the
// generated docs/ci-data.js is read, so a mistake in either shows up as a difference on the page.
const load = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
const records = load('../incidents/records.json');
const inputs = load('../records/ci/inputs.json');
const links = load('../records/ci/links.json');
const runs = load('../records/ci/runs.json');
const url = process.argv[2] || new URL('../docs/ci.html',import.meta.url).href;

const METHODS = ['agent','direct'], KINDS = ['correct','wrong','unknown'];
const TAGS = {original:'original case',new:'v1.5 case',extension:'v1.7 case'};

// The frozen baseline of 13: [incident, cohort, agent verdict, direct verdict, agent requests, agent ms, direct ms].
// Every incident that is not listed here belongs to the "extension" cohort.
const BASELINE = [
  ['chromium-runner','original','correct','correct',1,7234,4326],
  ['eslint-import','original','correct','correct',1,6775,4102],
  ['flask-types','original','correct','correct',1,6559,3687],
  ['bun-diagnostic','original','correct','correct',3,15022,4916],
  ['got-redirect-reuse','original','wrong','wrong',3,14957,6959],
  ['typescript-eslint-expression','original','correct','correct',1,6564,4562],
  ['typescript-eslint-realpath','original','correct','correct',1,7157,4001],
  ['execa-shared-input','new','unknown','unknown',3,13377,4382],
  ['django-docs-lint','new','wrong','wrong',1,6155,4631],
  ['svelte-depth-argument','new','correct','correct',1,6349,4447],
  ['python-driver-library','new','correct','unknown',3,13196,3952],
  ['jquery-chrome-table','new','unknown','correct',3,16140,5481],
  ['java-driver-unzip','new','correct','correct',1,6275,3734]
];
const baselineCohort = new Map(BASELINE.map(([id,cohort])=>[id,cohort]));

const one = (list,what) => { assert.equal(list.length,1,'Expected exactly one '+what); return list[0]; };
assert.equal(inputs.length,records.length,'inputs and records differ in number');
assert.equal(links.length,records.length,'links and records differ in number');
assert.equal(runs.length,inputs.length*2,'expected an agent and a direct run for each input');

const expected = inputs.map(input => {
  const incident = one(links.filter(l=>l.id===input.id),'link for input '+input.id).incident;
  const record = one(records.filter(r=>r.id===incident),'record '+incident);
  const row = {id:incident,cohort:baselineCohort.get(incident) ?? 'extension'};
  for(const method of METHODS) {
    const {calls} = one(runs.filter(r=>r.id===input.id && r.mode===method),method+' run for '+incident);
    const replies = calls.map(call=>JSON.parse(call.reply));
    const said = replies.at(-1).groups[0].cause;
    row[method] = {
      verdict: said===record.cause ? 'correct' : said==='unknown' ? 'unknown' : 'wrong',
      ms: calls.reduce((sum,call)=>sum+call.ms,0),
      requests: replies.filter(reply=>reply.calls).length
    };
  }
  return row;
});

const inGroup = (row,group) => group==='all' || (group==='baseline' ? row.cohort!=='extension' : row.cohort===group);
// Counts for one group and method. Works for rows counted from the raw files and for rows read from the page.
function total(rows,group,method) {
  const sum = {cases:0,correct:0,wrong:0,unknown:0,ms:0};
  for(const row of rows.filter(r=>inGroup(r,group))) {
    sum.cases++;
    sum[row[method].verdict]++;
    sum.ms+=row[method].ms;
  }
  return sum;
}
const requests = (rows,group) => rows.filter(r=>inGroup(r,group)).reduce((sum,r)=>sum+r.agent.requests,0);

// Regression for the baseline, on the raw files: same incidents, same order, same result for every case.
assert.deepEqual(
  expected.slice(0,BASELINE.length).map(e=>[e.id,e.cohort,e.agent.verdict,e.direct.verdict,e.agent.requests,e.agent.ms,e.direct.ms]),
  BASELINE,'The baseline incidents or their recorded results changed');
assert.equal(total(expected,'baseline','agent').cases,13);
const hasExtension = total(expected,'extension','agent').cases>0;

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

    // Walk every case and note what the page shows for it.
    const seen=[];
    for(const [i,r] of records.entries()) {
      const want=expected[i];
      assert.equal(want.id,r.id,'inputs and records are in a different order at '+i);
      if(i)await key('next').click();
      assert.equal(await key('case').getAttribute('data-case'),r.id);
      assert.equal(await key('case-title').textContent(),r.summary);
      assert.equal(await key('fix-link').getAttribute('href'),r.source);
      for(const [side,label] of [['failed','failed-job-link'],['passed','passed-job-link']]){
        assert.equal(await key(label).getAttribute('href'),'https://github.com/'+r.repo+'/actions/runs/'+r[side].run+'/job/'+r[side].job);
      }
      const shown={id:r.id,cohort:await key('cohort').getAttribute('data-cohort')};
      assert.equal(shown.cohort,want.cohort,'cohort of '+r.id);
      assert.equal(await key('cohort').textContent(),TAGS[want.cohort]);
      for(const method of METHODS) {
        shown[method]={
          verdict:await key('verdict-'+method).getAttribute('data-verdict'),
          ms:Number(await key('time-'+method).getAttribute('data-ms'))
        };
        assert.equal(shown[method].verdict,want[method].verdict,method+' verdict of '+r.id);
        assert.equal(shown[method].ms,want[method].ms,method+' model time of '+r.id);
      }
      shown.agent.requests=await key('trail').locator('li').count();
      assert.equal(shown.agent.requests,want.agent.requests,'agent requests of '+r.id);
      seen.push(shown);
      await key('all-evidence').locator('summary').click();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+r.id);
    }
    assert(await key('next').isDisabled());

    // Regression for the baseline, on the page: the numbers published before the extension.
    assert.equal(requests(seen,'baseline'),23);
    for(const method of METHODS) {
      const pick=group=>{const {correct,wrong,unknown}=total(seen,group,method);return {correct,wrong,unknown};};
      assert.deepEqual(pick('original'),{correct:6,wrong:1,unknown:0});
      assert.deepEqual(pick('new'),{correct:3,wrong:1,unknown:2});
      assert.deepEqual(pick('baseline'),{correct:9,wrong:2,unknown:2});
    }

    // Overall scores and the cohort breakdown: page walk, score cells and raw files must all agree.
    for(const method of METHODS) {
      const raw=total(expected,'all',method);
      assert.deepEqual(total(seen,'all',method),raw);
      for(const kind of KINDS)assert.equal(await key('score-'+method+'-'+kind).textContent(),String(raw[kind]));
      const time=key('score-'+method+'-time');
      assert.equal(await time.getAttribute('data-cases'),String(raw.cases));
      assert.equal(await time.getAttribute('data-ms'),String(raw.ms));
      assert((await time.textContent()).startsWith(raw.cases+' case'));

      let rows=0;
      for(const group of ['original','new','baseline','extension']) {
        const part=total(expected,group,method);
        const visible=part.cases>0 && (group!=='baseline' || hasExtension);
        const name='cohort-'+method+'-'+group;
        assert.equal(await key(name).count(),visible?1:0,name+' row');
        if(!visible)continue;
        rows++;
        assert.deepEqual(total(seen,group,method),part,name);
        for(const kind of KINDS)assert.equal(await key(name+'-'+kind).textContent(),String(part[kind]),name+' '+kind);
        assert.equal(await key(name+'-time').getAttribute('data-cases'),String(part.cases));
        assert.equal(await key(name+'-time').getAttribute('data-ms'),String(part.ms));
      }
      assert.equal(await key('cohorts-'+method).locator('tbody tr').count(),rows);
    }

    // The summary under the headline uses the same computed numbers.
    const summary=key('summary');
    assert.equal(await summary.getAttribute('data-cases'),String(expected.length));
    for(const method of METHODS) {
      const raw=total(expected,'all',method);
      assert.equal(await summary.getAttribute('data-'+method+'-correct'),String(raw.correct));
      assert.equal(await summary.getAttribute('data-'+method+'-ms'),String(raw.ms));
    }
    const sentence=await summary.textContent();
    assert(sentence.includes(total(expected,'all','agent').correct+' of '+expected.length+' categories right'),sentence);

    // The breakdown stays readable: no clipped cell and no table wider than its card.
    assert(await page.locator('.cohorts th, .cohorts td').evaluateAll(cells=>cells.every(c=>c.scrollWidth<=c.clientWidth+1)),'clipped cohort cell at '+width);
    assert(await page.locator('.cohorts').evaluateAll(tables=>tables.every(t=>{
      const inner=t.getBoundingClientRect(), outer=t.parentElement.getBoundingClientRect();
      return inner.left>=outer.left-1 && inner.right<=outer.right+1;
    })),'cohort table wider than its card at '+width);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);

    await key('prev').click();
    await key('case-select').selectOption('0');
    assert(await key('prev').isDisabled());
    for(const id of ['django-docs-lint',records.at(-1).id]) {
      await page.goto(url+'#'+id);
      await page.reload();
      assert.equal(await key('case').getAttribute('data-case'),id);
    }
    assert.deepEqual(errors,[]);
    console.log(width+'px: '+records.length+' cases ('+total(expected,'baseline','agent').cases+' baseline, '
      +total(expected,'extension','agent').cases+' extension), '+requests(seen,'all')
      +' requests, scores, cohorts, timing, navigation and source links checked');
    await page.close();
  }
} finally { await browser.close(); }
