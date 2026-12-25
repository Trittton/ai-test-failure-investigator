(() => {
  'use strict';

  const CAUSES = { product: 'Product bug', test: 'Test problem', infrastructure: 'Infrastructure', unknown: 'Unknown' };
  // The two symptom sets. "expected" is the category built into each set.
  const VIEWS = {
    real: { name: 'Library bug', expected: 'product', answer: 'realAnswer' },
    control: { name: 'Bad test', expected: 'test', answer: 'controlAnswer' },
  };

  const $ = (selector) => document.querySelector(selector);
  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  // Audit rows can hold mixed categories such as "test / unknown".
  const label = (value) => String(value).split(' / ').map((v) => CAUSES[v] ?? v).join(' / ');

  // All dynamic content goes through text nodes; no HTML strings are parsed.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name === 'onclick') node.addEventListener('click', value);
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  const show = (value) => JSON.stringify(value) ?? String(value);

  // One value if every attempt agreed, otherwise all of them in order.
  function attempts(values) {
    const shown = values.map(show);
    const same = new Set(shown).size === 1;
    return [
      same ? shown[0] : shown.join(' · '),
      el('small', {}, same ? `Same in ${shown.length} of ${shown.length} attempts` : `Differed across ${shown.length} attempts`),
    ];
  }

  const values = (entries) => el('dl', { class: 'values' }, entries.map(([term, content, cls]) =>
    el('div', { class: cls }, el('dt', {}, term), el('dd', {}, content))));

  const code = (text) => el('pre', { tabindex: '0' }, el('code', {}, text));

  const checkValues = (item, check) => values([
    ['Expected', show(check.expected)],
    [`Old release ${item.before}`, attempts(check.before), 'bad'],
    [`Fixed release ${item.after}`, attempts(check.after), 'good'],
  ]);

  const controlValues = (item) => values([
    ['Test expected (wrong on purpose)', show(item.control.expected), 'bad'],
    [`Fixed release ${item.after} returned`, attempts(item.control.after)],
    ['Correct expectation', show(item.control.correct), 'good'],
  ]);

  const answerCause = (item, view) => causeOf(item[VIEWS[view].answer].cause);
  const matches = (item, view) => answerCause(item, view) === VIEWS[view].expected;
  const verdict = (item, view) => {
    if (matches(item, view)) return '✓ Expected category';
    return answerCause(item, view) === 'unknown' ? '≠ Abstained' : '≠ Different category';
  };

  function issueLink(item) {
    // Only web links from the data file are turned into anchors.
    return /^https:\/\//.test(item.issue)
      ? el('a', { href: item.issue, rel: 'noopener noreferrer' }, 'Upstream fix or report ↗')
      : null;
  }

  function mountCases(cases) {
    const state = { id: cases[0].id, view: 'real', mistakes: false };
    const list = $('#list');
    const box = $('#detail');
    const shown = () => cases.filter((c) => !state.mistakes || !matches(c, 'real') || !matches(c, 'control'));
    // With the filter on, open the side of the case that actually missed.
    const viewFor = (c) => (state.mistakes && matches(c, state.view) ? (state.view === 'real' ? 'control' : 'real') : state.view);

    function reveal() {
      box.focus({ preventScroll: true });
      box.scrollIntoView({ block: 'start' });
    }

    function renderList() {
      const rows = shown();
      $('#count').textContent = `${rows.length} of ${cases.length} cases shown`;
      list.replaceChildren(...rows.map((c) => el('li', {}, el('button', {
        type: 'button',
        class: `case ${answerCause(c, 'real')}`,
        'data-id': c.id,
        'aria-current': c.id === state.id ? 'true' : undefined,
        onclick: () => {
          state.id = c.id;
          state.view = viewFor(c);
          for (const button of list.querySelectorAll('.case')) button.removeAttribute('aria-current');
          list.querySelector(`[data-id="${CSS.escape(String(c.id))}"]`).setAttribute('aria-current', 'true');
          renderDetail();
          if (window.innerWidth <= 820) reveal();
        },
      }, el('span', {},
        el('strong', {}, el('small', {}, c.package), c.summary),
        Object.entries(VIEWS).map(([view, meta]) => el('span', { class: 'meta' },
          el('span', {}, `${meta.name} → ${CAUSES[answerCause(c, view)]}`),
          el('span', { class: matches(c, view) ? 'flag ok' : 'flag' }, verdict(c, view)))))))));
    }

    function realEvidence(item) {
      return item.checks.map((check, i) => el('div', { class: 'check-block' },
        el('h4', {}, i === 0 ? 'Sent to the model (old release only)' : 'Independent reproduction, not sent'),
        el('h5', {}, check.title),
        code(check.code),
        checkValues(item, check)));
    }

    function controlEvidence(item) {
      return el('div', { class: 'check-block' },
        el('h4', {}, 'Sent to the model (fixed release only)'),
        el('h5', {}, item.control.title),
        code(item.control.code),
        controlValues(item),
        el('p', {}, el('b', {}, 'Reference rationale · '), item.control.reason));
    }

    function answer(item) {
      const reply = item[VIEWS[state.view].answer];
      const cause = answerCause(item, state.view);
      return el('div', { class: `answer ${cause}` },
        el('h4', {}, 'AI answer'),
        el('span', { class: 'big' }, CAUSES[cause]),
        el('p', { class: matches(item, state.view) ? 'flag ok' : 'flag' },
          `${verdict(item, state.view)} · reference category “${CAUSES[VIEWS[state.view].expected]}”`),
        el('h4', {}, 'Hypothesis (unverified)'),
        el('p', {}, reply.hypothesis),
        reply.evidence?.length > 0 && [
          el('h4', {}, 'Cited evidence'),
          el('ul', { class: 'quotes' }, reply.evidence.map((quote) => el('li', {}, quote))),
        ],
        el('div', { class: 'next' }, el('h4', {}, 'Next check'), el('p', {}, reply.nextCheck || 'None given.')));
    }

    function renderDetail() {
      const rows = shown();
      const item = rows.find((c) => c.id === state.id);
      if (!item) {
        box.replaceChildren(el('h3', {}, 'No answers missed the expected category.'), el('p', {}, 'Untick the filter to browse every case.'));
        return;
      }
      box.replaceChildren(...[
        el('p', { class: 'eyebrow' }, `${item.package} · ${item.before} → ${item.after}`),
        el('h3', {}, item.summary),
        issueLink(item),
        el('div', { class: 'seg views', role: 'group', 'aria-label': 'Which failure to inspect' },
          Object.entries(VIEWS).map(([view, meta]) => el('button', {
            type: 'button',
            'data-view': view,
            'aria-pressed': String(view === state.view),
            onclick: () => {
              state.view = view;
              renderDetail();
              box.querySelector(`[data-view="${view}"]`).focus({ preventScroll: true });
            },
          }, meta.name))),
        answer(item),
        state.view === 'real' ? realEvidence(item) : controlEvidence(item),
      ].flat(Infinity).filter(Boolean));
    }

    function render() {
      const rows = shown();
      if (rows.length && !rows.some((c) => c.id === state.id)) state.id = rows[0].id;
      const current = rows.find((c) => c.id === state.id);
      if (current) state.view = viewFor(current);
      renderList();
      renderDetail();
    }

    $('#mistakes').addEventListener('change', (event) => {
      state.mistakes = event.target.checked;
      render();
    });
    render();

    return (id, view) => {
      Object.assign(state, { id, view, mistakes: false });
      $('#mistakes').checked = false;
      render();
      reveal();
    };
  }

  function renderExample(item, open) {
    const check = item.checks[0];
    const story = (view, title, source, table) => el('div', { class: `story ${VIEWS[view].expected}` },
      el('h2', {}, title),
      el('p', {}, el('b', {}, item.package), ` · ${source.title}`),
      code(source.code),
      table,
      el('p', { class: `said ${answerCause(item, view)}` }, 'Model answered: ', el('b', {}, CAUSES[answerCause(item, view)]), ` · ${verdict(item, view)}`),
      el('button', { type: 'button', class: 'link', onclick: () => open(item.id, view) }, `Inspect this ${VIEWS[view].name.toLowerCase()} →`));
    $('#example').replaceChildren(
      story('real', 'The library was wrong', check, checkValues(item, check)),
      story('control', 'The test was wrong', item.control, controlValues(item)));
  }

  function renderCounts(cases) {
    const causes = Object.keys(CAUSES);
    $('#count-table').replaceChildren(el('table', { class: 'counts' },
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, 'Symptom set'),
        causes.map((cause) => el('th', { scope: 'col' }, cause === 'unknown' ? 'Unknown (abstained)' : CAUSES[cause])))),
      el('tbody', {}, Object.entries(VIEWS).map(([view, meta]) => el('tr', {},
        el('th', { scope: 'row' }, meta.name, el('small', {}, `${cases.length} symptoms`)),
        causes.map((cause) => el('td', { class: cause === meta.expected ? 'expected' : undefined },
          String(cases.filter((c) => answerCause(c, view) === cause).length),
          cause === meta.expected && el('small', {}, 'expected'))))))));
  }

  function renderIsolation({ pooled, repeats, rows }) {
    const heads = ['Pooled · 3 runs','Isolated · 3 runs'];
    const metric = (name, value) => el('tr', {}, el('th', { scope: 'row' }, name), [pooled,repeats].map((runs) => el('td', {}, runs.map(value).join(' · '))));
    const changed = rows.filter(r=>new Set([...r.pooledRepeats,...r.isolatedRepeats]).size>1);

    const changes = (list, caption) => el('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': caption },
      el('table', { class: 'changes' },
        el('thead', {}, el('tr', {}, ['Case', 'Expected', 'Pooled runs', 'Isolated runs'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, list.map((r) => el('tr', {},
          el('th', { scope: 'row' }, r.summary),
          el('td', {}, label(r.expected)),
          [r.pooledRepeats,r.isolatedRepeats].map(values=>el('td',{},values.map((v,i)=>el('div',{class:v===r.expected?'flag ok':'flag'},(i+1)+'. '+label(v)+(v===r.expected?' ✓':' ≠'))))))))));

    $('#iso-root').replaceChildren(...[
      el('table', { class: 'scores' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Measure'), heads.map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {},
          metric('Known cases correct', (s) => `${s.correct} / ${s.labeled}`),
          metric('Ambiguous cases abstained', (s) => `${s.abstained} / ${s.ambiguous}`),
          metric('Grouping pair F1', (s) => s.pairF1.toFixed(2)))),
      el('h3', {}, `${changed.length} of ${rows.length} cases received different answers across runs`),
      el('p', {}, 'Each column lists answers in recording order. The three runs on either side are independent.'),
      changed.length > 0 && changes(changed, 'Category changes'),
      el('div', { class: 'caveat' }, el('p', {}, 'Isolated sessions cannot group symptoms across session boundaries. This makes the grouping task easier. The runs used the same model ID and prompt instructions at different times, so other variation is possible.')),
      el('details', { class: 'allrows' }, el('summary', {}, `All ${rows.length} cases`), changes(rows, 'All audited cases')),
    ].filter(Boolean));
    $('#isolation').hidden = false;
  }

  function fail(error) {
    console.error(error);
    const notice = $('#notice');
    notice.textContent = 'Some recorded results are missing or do not match the expected format. Check docs/field-data.js.';
    notice.hidden = false;
  }

  // The two datasets fail independently.
  try {
    const cases = window.FIELD?.cases;
    if (!cases?.length) throw new Error('No recorded field cases');
    $('#app').hidden = false;
    renderCounts(cases);
    const open=mountCases(cases);
    renderExample(cases.find(c=>c.id==='hangul'),open);
    $('#miss').addEventListener('click',()=>open('portuguese','real'));
  } catch (error) {
    $('#app').hidden = true;
    $('#example').replaceChildren();
    fail(error);
  }

  try {
    if (!window.FIELD?.isolation?.rows?.length) throw new Error('No recorded isolation audit');
    renderIsolation(window.FIELD.isolation);
  } catch (error) {
    $('#iso-root').replaceChildren();
    fail(error);
  }
})();
