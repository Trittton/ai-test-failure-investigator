(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  // Preserve links to the original browser experiment.
  const legacy = () => {
    if (/^#(workbench|benchmarks|method|detail|map|app)$/.test(location.hash)) {
      location.replace('./shop.html'+location.hash);
      return true;
    }
  };
  if (legacy()) return;
  const pairs = window.TRACE.pairs;
  const invoices = pairs.key.cases.filter(c => c.pair === 'invoice-total');
  const agent = pairs.runs.find(r => r.method === 'agent');
  const tools = {dom:'Page structure (DOM)',network:'Network requests',actions:'Browser actions'};
  // Edited summaries of the recorded Claude Sonnet answers. The page says so in #disclosure
  // and shows the original answer unchanged in #json.
  const interpretations = {
    product: {
      headline:'Check the shop.',
      reason:'The items add up to $128 and shipping is free. The receipt leaves $12 unexplained.',
      next:'Compare the receipt with the payment record. Did the customer actually pay $140, or is the displayed total wrong?',
      flip:'Try the same test with express shipping →'
    },
    test: {
      headline:'Check the test.',
      reason:'The test counted only the items. Add $12 for express shipping and the $140 total makes sense.',
      next:'Check whether this order qualifies for free delivery. If the fee applies, the test should include it in the expected total.',
      flip:'Try the same test with free shipping →'
    }
  };

  function show(cause) {
    const id = invoices.find(c => c.cause === cause).ids[0];
    const episode = pairs.episodes.find(e => e.ids.includes(id));
    const answer = agent.response.groups.find(g => g.ids.includes(id));
    const copy = interpretations[answer.cause];
    const paid = cause === 'test';
    $('#shipping').textContent = paid ? 'Express shipping' : 'Standard shipping';
    $('#fee').textContent = paid ? '$12.00' : 'Free';
    $('#screenshot').href = 'frames/pairs/'+id+'.png';
    $('#suspect').textContent = copy.headline;
    $('#reason').textContent = copy.reason;
    $('#next').textContent = copy.next;
    $('#flip').textContent = copy.flip;
    $('#flip').onclick = () => select(paid ? 'product' : 'test');
    for(const button of document.querySelectorAll('[data-choice]')) {
      button.setAttribute('aria-pressed',String(button.dataset.choice === cause));
    }
    $('#error').textContent = pairs.bundle.items.find(i => i.id === id).error;
    $('#json').textContent = JSON.stringify({groups:[answer]},null,2);
    $('#steps').replaceChildren(...episode.steps.map(step => {
      const row = document.createElement('details');
      row.open=step.tool==='dom';
      row.className='raw';
      const label=document.createElement('summary');
      label.textContent='Round '+step.round+' · '+tools[step.tool];
      const purpose=document.createElement('p');
      purpose.textContent=step.reason;
      const result=document.createElement('pre');
      result.tabIndex=0;
      result.textContent=step.result.length ? step.result.join('\n') : '[]  No network requests recorded';
      row.append(label,purpose);
      if(step.tool==='dom'){
        const total=step.result.findIndex(line=>line.includes('"Subtotal"'));
        const extract=document.createElement('pre');
        extract.textContent=step.result.slice(total,total+6).join('\n');
        const full=document.createElement('details');
        const title=document.createElement('summary');
        title.textContent='Show the full page structure';
        full.append(title,result);
        row.append(extract,full);
      }else row.append(result);
      return row;
    }));
  }
  function select(cause) {
    show(cause);
    if (location.protocol !== 'file:') history.replaceState(null,'',cause==='test'?'#express':'#standard');
  }
  const route=()=>{ if(!legacy())show(location.hash==='#express'?'test':'product'); };
  route();
  addEventListener('hashchange',()=>{ if(['#express','#standard'].includes(location.hash))route();else legacy(); });
  for (const button of document.querySelectorAll('[data-choice]')) {
    button.disabled=false;
    button.addEventListener('click',()=>select(button.dataset.choice));
  }
  $('#flip').disabled=false;

  function bar(selector,label,hits,total,ms) {
    const row=document.createElement('div');
    row.className='bar';
    const name=document.createElement('span'), fill=document.createElement('i');
    const score=document.createElement('b'), time=document.createElement('small');
    name.textContent=label;
    fill.style.setProperty('--pct',(100*hits/total)+'%');
    score.textContent=hits+' / '+total;
    time.textContent=ms===null?'—':(ms/1000).toFixed(1)+' s';
    row.append(name,fill,score,time);
    $(selector).append(row);
  }
  const labels={rules:'Rules',text:'Text only',vision:'With images',agent:'Agent'};
  for(const r of pairs.runs)bar('#visual-score',labels[r.method],r.score.correct,r.score.labeled,r.ms);
  const cases=window.CI.cases;
  for(const mode of ['direct','agent']) {
    const correct=cases.filter(c=>c[mode].response.groups[0].cause===c.record.cause).length;
    bar('#ci-score',mode==='direct'?'All at once':'Agent',correct,cases.length,cases.reduce((n,c)=>n+c[mode].ms,0));
  }
})();
