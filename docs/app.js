(() => {
  'use strict';

  const CAUSES = {
    product: { label: 'Product bug', mark: 'P' },
    test: { label: 'Test problem', mark: 'T' },
    infrastructure: { label: 'Infrastructure', mark: 'I' },
    unknown: { label: 'Not sure', mark: '?' },
  };
  const $ = (selector) => document.querySelector(selector);
  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // All dynamic content goes through text nodes; no HTML strings are parsed.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name === 'onclick') node.addEventListener('click', value);
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat().filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  const data = window.REPLAY;
  const state = { split: 'eval', model: 1, view: 'model', cause: 'all', query: '', mismatch: false, selected: null, item: null };
  let ctx;

  function fail(message) {
    $('#notice').textContent = message;
    $('#notice').hidden = false;
    $('#app').hidden = true;
  }

  // Joins one model response with the answer key.
  function analyse() {
    const run = data[state.split];
    const model = run.models[state.model] ?? run.models[0];
    const items = new Map(run.bundle.items.map((item) => [item.id, item]));
    const number = new Map(run.bundle.items.map((item, i) => [item.id, i + 1]));
    const groups = model.response.groups.map((g, i) => ({ ...g, key: `g${i}`, name: `Group ${i + 1}`, cause: causeOf(g.cause) }));
    const faults = run.key.cases.map((c, i) => ({ ...c, key: `f${i}`, name: `Fault ${i + 1}`, cause: causeOf(c.cause) }));
    const groupOf = new Map(groups.flatMap((g) => g.ids.map((id) => [id, g])));
    const faultOf = new Map(faults.flatMap((f) => f.ids.map((id) => [id, f])));

    for (const g of groups) {
      g.faults = [...new Set(g.ids.map((id) => faultOf.get(id)).filter(Boolean))];
      const problems = [];
      if (g.faults.length > 1) problems.push(`merges ${g.faults.length} different faults`);
      if (g.faults.some((f) => f.ids.some((id) => !g.ids.includes(id)))) problems.push('leaves related failures in other groups');
      if (g.faults.some((f) => f.cause !== g.cause)) problems.push(g.cause === 'unknown' ? 'does not name a cause' : 'names the wrong cause');
      g.problems = problems;
    }
    for (const f of faults) {
      f.groups = [...new Set(f.ids.map((id) => groupOf.get(id)).filter(Boolean))];
      const problems = [];
      if (f.groups.length > 1) problems.push(`split across ${f.groups.length} groups`);
      if (f.groups.some((g) => g.ids.some((id) => !f.ids.includes(id)))) problems.push('mixed with another fault');
      if (f.groups.some((g) => g.cause !== f.cause)) problems.push('cause not matched in every group');
      f.problems = problems;
    }
    return { run, model, items, number, groups, faults, groupOf, faultOf };
  }

  const entries = () => (state.view === 'model' ? ctx.groups : ctx.faults);
  const titleOf = (entry) => {
    if (state.view === 'truth') return entry.summary;
    return entry.hypothesis || ctx.items.get(entry.ids[0])?.title || entry.name;
  };

  function visible() {
    const query = state.query.trim().toLowerCase();
    return entries().filter((entry) => {
      if (state.cause !== 'all' && entry.cause !== state.cause) return false;
      if (state.mismatch && !entry.problems.length) return false;
      if (!query) return true;
      const hay = [titleOf(entry), entry.name, ...entry.ids.map((id) => {
        const it = ctx.items.get(id);
        return it ? [it.title, it.error, it.stack, it.code, ...(it.steps ?? []), ...(it.network ?? []), ...(it.console ?? [])].join('\n') : '';
      })].join('\n').toLowerCase();
      return hay.includes(query);
    });
  }

  function select(key, item) {
    state.selected = key;
    state.item = item ?? null;
    render();
  }

  function renderFacts() {
    const { run } = ctx;
    const fact = (term, value, cls) => el('div', { class: cls }, el('dt', {}, term), el('dd', {}, String(value)));
    $('#facts').replaceChildren(
      fact('Failures', run.bundle.items.length),
      fact('Injected faults', run.key.cases.length),
      fact('Groups proposed', ctx.groups.length),
      fact('Recorded', String(run.date).slice(0, 10), 'small'),
    );
  }

  function renderControls() {
    $('#models').replaceChildren(...ctx.run.models.map((m, i) => el('button', {
      type: 'button',
      'data-key': `model${i}`,
      'aria-pressed': String(ctx.model === m),
      onclick: () => { state.model = i; state.selected = null; render(); },
    }, m.kind === 'rules' ? `Rules baseline` : m.name)));
    for (const button of document.querySelectorAll('[data-split]')) button.setAttribute('aria-pressed', String(button.dataset.split === state.split));
    for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));

    const options = [['all', 'All'], ...Object.entries(CAUSES).map(([k, v]) => [k, v.label])];
    $('#filters').replaceChildren(...options.map(([value, label]) => {
      const n = value === 'all' ? entries().length : entries().filter((e) => e.cause === value).length;
      return el('button', {
        type: 'button',
        'data-key': `cause-${value}`,
        'aria-pressed': String(state.cause === value),
        onclick: () => { state.cause = value; render(); },
      }, `${label} ${n}`);
    }));
  }

  function renderMap(shown, current) {
    $('#map-caption').textContent = state.view === 'model'
      ? `${plural(ctx.run.bundle.items.length, 'failure')} sorted into ${plural(ctx.groups.length, 'group')}. Each square is one failing test; each box is one proposed problem. A dashed box differs from the answer key.`
      : `The answer key: ${plural(ctx.faults.length, 'injected fault')}. A dashed box was not reproduced exactly by ${ctx.model.kind === 'rules' ? 'the rules baseline' : ctx.model.name}.`;
    $('#map').replaceChildren(...entries().map((entry) => el('div', {
      class: `cluster${entry === current ? ' current' : ''}${entry.problems.length ? ' differs' : ''}`,
      role: 'group',
      'aria-label': `${entry.name}, ${CAUSES[entry.cause].label}`,
    }, entry.ids.map((id) => {
      const label = `${entry.name}, failure ${ctx.number.get(id)}: ${ctx.items.get(id)?.title ?? id}. ${CAUSES[entry.cause].label}`;
      return el('button', {
        type: 'button',
        class: `tile ${entry.cause}${entry === current && state.item === id ? ' on' : ''}`,
        'data-key': `tile-${id}`,
        title: label,
        'aria-label': label,
        onclick: () => {
          if (!shown.includes(entry)) resetFilters();
          select(entry.key, id);
        },
      }, CAUSES[entry.cause].mark);
    }))));
  }

  function resetFilters() {
    state.cause = 'all';
    state.query = '';
    state.mismatch = false;
    $('#search').value = '';
    $('#mismatch').checked = false;
  }

  function renderList(shown, current) {
    $('#count').textContent = `${shown.length} of ${entries().length} ${state.view === 'model' ? 'groups' : 'faults'} shown`;
    $('#list').replaceChildren(...shown.map((entry) => el('li', {}, el('button', {
      type: 'button',
      class: `case ${entry.cause}`,
      'data-key': `case-${entry.key}`,
      'aria-current': entry === current ? 'true' : undefined,
      onclick: () => select(entry.key),
    }, el('span', {},
      el('strong', {}, titleOf(entry)),
      el('span', { class: 'meta' },
        el('span', { class: 'kind' }, CAUSES[entry.cause].label),
        el('span', {}, plural(entry.ids.length, 'failure')),
        el('span', { class: entry.problems.length ? 'flag' : 'flag ok' }, entry.problems.length ? '≠ differs from key' : '✓ matches key'),
      ))))));
  }

  // Highlights the parts of an observation that the response quoted verbatim.
  function highlighted(text, quotes) {
    const source = String(text);
    const phrases = quotes.flatMap((q) => [String(q), ...[...String(q).matchAll(/["“`']([^"”`']{6,})["”`']/g)].map((m) => m[1])])
      .filter((p) => p.length >= 6);
    const spans = [];
    for (const phrase of phrases) {
      const at = source.indexOf(phrase);
      if (at >= 0) spans.push([at, at + phrase.length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const out = [];
    let done = 0;
    for (const [start, end] of spans) {
      if (end <= done) continue;
      const from = Math.max(start, done);
      out.push(source.slice(done, from), el('mark', {}, source.slice(from, end)));
      done = end;
    }
    out.push(source.slice(done));
    return out;
  }

  function evidence(item, quotes) {
    const attempts = item.attempts ?? [];
    const failed = attempts.filter((a) => a === 'fail').length;
    const block = (title, text, cls) => text && el('div', { class: 'field' }, el('h4', {}, title), el('pre', { class: cls, tabindex: '0' }, highlighted(text, quotes)));
    const lines = (title, values, tag) => values?.length > 0 && el('div', { class: 'field' }, el('h4', {}, title), el(tag, {}, values.map((v) => el('li', {}, highlighted(v, quotes)))));
    return [
      el('div', { class: 'testhead' },
        el('h5', {}, highlighted(item.title, quotes)),
        el('div', { class: 'history' },
          attempts.map((a, i) => el('span', { class: `run ${a === 'pass' ? 'pass' : 'fail'}`, title: `Attempt ${i + 1}` }, a === 'pass' ? 'PASS' : 'FAIL')),
          el('span', {}, `Observed: failed ${failed} of ${attempts.length}`))),
      block('Error', item.error, 'err'),
      block('Recorded steps as Playwright code', item.code),
      lines('Steps', item.steps, 'ol'),
      lines('Network', item.network, 'ul'),
      lines('Console', item.console, 'ul'),
      block('Stack', item.stack),
    ];
  }

  // One analysis as given by the investigator.
  function analysis(group) {
    return [
      el('div', { class: 'block' }, el('h4', {}, 'Observations it cited'),
        group.evidence?.length ? el('ul', { class: 'quotes' }, group.evidence.map((q) => el('li', {}, q))) : el('p', {}, 'None given.')),
      el('div', { class: 'block next' }, el('h4', {}, 'Next check'), el('p', {}, group.nextCheck || 'None given.')),
    ];
  }

  function side(heading, cause, text) {
    return el('div', { class: cause }, el('h4', {}, heading), el('span', { class: 'big' }, CAUSES[cause].label), el('p', {}, text));
  }

  function renderDetail(current) {
    const box = $('#detail');
    if (!current) {
      box.replaceChildren(el('h3', {}, 'No cases match these filters.'), el('p', {}, 'Clear the search or choose another cause.'));
      return;
    }
    const ids = current.ids.filter((id) => ctx.items.has(id));
    const id = ids.includes(state.item) ? state.item : ids[0];
    state.item = id ?? null;
    const isModel = state.view === 'model';
    const groups = isModel ? [current] : current.groups;
    const itemGroup = ctx.groupOf.get(id);
    const who = ctx.model.kind === 'rules' ? 'Rules baseline said' : 'Investigator said';

    const said = isModel
      ? side(who, current.cause, `${plural(current.ids.length, 'failure')} placed together.`)
      : el('div', {}, el('h4', {}, who), groups.map((g) => el('p', { class: g.cause },
        el('span', { class: 'big' }, `${g.name}: ${CAUSES[g.cause].label}`), g.hypothesis)));
    const actual = isModel
      ? el('div', {}, el('h4', {}, 'Actually injected'), current.faults.map((f) => el('p', { class: f.cause },
        el('span', { class: 'big' }, CAUSES[f.cause].label),
        `${f.summary} (${current.ids.filter((x) => f.ids.includes(x)).length} of its ${f.ids.length} failures are in this group)`)))
      : side('Actually injected', current.cause, current.summary);

    box.replaceChildren(...[
      el('p', { class: 'eyebrow' }, `${current.name} · ${plural(current.ids.length, 'affected test')}`),
      el('h3', {}, titleOf(current)),
      el('div', { class: 'compare' }, said, actual,
        el('div', { class: current.problems.length ? 'verdict off' : 'verdict' },
          current.problems.length ? `≠ Mismatch: ${current.problems.join('; ')}.` : '✓ Same failures together, same cause.')),
      isModel ? analysis(current) : (itemGroup ? analysis(itemGroup) : []),
      el('div', { class: 'block' },
        el('h4', {}, 'Raw evidence, as the investigator received it'),
        el('div', { class: 'tabs', role: 'group', 'aria-label': 'Affected tests' }, ids.map((x) => el('button', {
          type: 'button',
          'data-key': `tab-${x}`,
          'aria-pressed': String(x === id),
          onclick: () => { state.item = x; render(); },
        }, `Failure ${ctx.number.get(x)}`))),
        id !== undefined && evidence(ctx.items.get(id), itemGroup?.evidence ?? [])),
    ].flat());
  }

  const fraction = (v) => (typeof v === 'number' && Number.isFinite(v) ? (v > 1 ? v / 100 : v) : 0);
  const percent = (v) => `${Math.round(fraction(v) * 100)}%`;
  const duration = (ms) => (ms < 1000 ? `${ms < 10 ? Number(ms.toFixed(2)) : Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const cost = (m) => {
    if (typeof m.costUsd === 'number') return `$${m.costUsd.toFixed(m.costUsd && m.costUsd < 0.01 ? 4 : 2)}`;
    return m.kind === 'rules' ? 'No model used' : 'Subscription';
  };

  // Faults that were not classified correctly because the answer was "unknown".
  function unknownFaults(run, m) {
    const causes = new Map(m.response.groups.flatMap((g) => g.ids.map((id) => [id, causeOf(g.cause)])));
    return run.key.cases.filter((c) => {
      const given = c.ids.map((id) => causes.get(id) ?? 'unknown');
      return given.includes('unknown') && given.some((cause) => cause !== c.cause);
    }).length;
  }

  // Raw counts for both datasets, with grouping and classification kept apart.
  function renderScores() {
    const splits = [['eval', 'Evaluation'], ['dev', 'Development']].filter(([s]) => data[s]);
    const card = (title, question, cell) => el('div', { class: 'score' },
      el('h3', {}, title),
      el('p', { class: 'sub' }, question),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Answers from'), splits.map(([, label]) => el('th', { scope: 'col' }, label)))),
        el('tbody', {}, data.eval.models.map((model) => el('tr', {},
          el('th', { scope: 'row' }, model.kind === 'rules' ? 'Rules' : 'AI model'),
          splits.map(([split]) => {
            const m = data[split].models.find((x) => x.kind === model.kind);
            if (!m) return el('td', {}, 'Not recorded');
            const [main, note] = cell(data[split], m);
            return el('td', {}, el('b', {}, main), el('span', {}, note));
          }))))));

    $('#scorecards').replaceChildren(
      card('Grouping', 'Which failures belong together? Counted in pairs of failures.', (run, m) => [
        `${m.score.tp} of ${m.score.tp + m.score.fn}`,
        `true pairs found · ${m.score.fn} missed · ${m.score.fp} wrongly joined`,
      ]),
      card('Classification', 'Product, test or infrastructure? Counted per injected fault.', (run, m) => {
        const unknown = unknownFaults(run, m);
        return [
          `${m.score.correct} of ${m.score.total}`,
          `faults correct · ${m.score.total - m.score.correct - unknown} wrong · ${unknown} unknown`,
        ];
      }));
  }

  function renderBenchmarks() {
    renderScores();

    const head = ['Dataset', 'Answers from', 'Causes correct', 'Accuracy', 'Precision', 'Recall', 'F1', 'Pairs right / extra / missed', 'Time', 'Cost'];
    const rows = ['eval', 'dev'].filter((s) => data[s]).flatMap((split) => data[split].models.map((m) => el('tr', { class: split === state.split ? 'active' : undefined },
      el('th', { scope: 'row' }, split === 'eval' ? 'Evaluation' : 'Development'),
      [m.name, `${m.score.correct} of ${m.score.total}`, percent(m.score.accuracy), percent(m.score.pairPrecision), percent(m.score.pairRecall), percent(m.score.pairF1),
        `${m.score.tp} / ${m.score.fp} / ${m.score.fn}`, duration(m.ms), cost(m)].map((v) => el('td', {}, v)))));
    $('#table').replaceChildren(
      el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, rows));
  }

  function render() {
    const focusKey = document.activeElement?.dataset?.key;
    ctx = analyse();
    const shown = visible();
    let current = shown.find((e) => e.key === state.selected);
    if (!current) {
      // Open on the largest group so the first view shows several related failures.
      current = [...shown].sort((a, b) => b.ids.length - a.ids.length)[0];
      state.selected = current?.key ?? null;
      state.item = null;
    }
    renderFacts();
    renderControls();
    renderDetail(current);
    renderList(shown, current);
    renderMap(shown, current);
    renderBenchmarks();
    if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  }

  // Opens one evaluation group from any dataset, model, view or filter state.
  function openGroup(kind, id) {
    state.split = 'eval';
    state.model = Math.max(0, data.eval.models.findIndex((m) => m.kind === kind));
    state.view = 'model';
    resetFilters();
    select(analyse().groupOf.get(id)?.key ?? null, id);
    const detail = $('#detail');
    detail.focus({ preventScroll: true });
    detail.scrollIntoView({ block: 'start' });
  }

  if (!data?.eval?.models?.length) {
    fail('No recorded results found. docs/results.js is missing or empty.');
    return;
  }

  for (const button of document.querySelectorAll('[data-split]')) {
    button.disabled = !data[button.dataset.split];
    button.addEventListener('click', () => { state.split = button.dataset.split; state.selected = null; resetFilters(); render(); });
  }
  for (const button of document.querySelectorAll('[data-view]')) {
    button.addEventListener('click', () => { state.view = button.dataset.view; state.selected = null; state.cause = 'all'; render(); });
  }
  $('#search').addEventListener('input', (e) => { state.query = e.target.value; render(); });
  $('#mismatch').addEventListener('change', (e) => { state.mismatch = e.target.checked; render(); });

  try {
    $('#app').hidden = false;
    render();
    for (const button of document.querySelectorAll('[data-open]')) {
      button.disabled = false;
      button.addEventListener('click', () => openGroup(button.dataset.open, button.dataset.item));
    }
  } catch (error) {
    console.error(error);
    fail('The recorded results do not match the expected format. See the browser console.');
  }
})();
