(() => {
  'use strict';

  const CAUSES = { product: 'Product bug', test: 'Test problem', infrastructure: 'Infrastructure', unknown: 'Unknown' };
  const METHODS = { original: 'Original rules', revised: 'Revised rules', sonnet: 'Sonnet' };
  const MODES = {
    full1: 'Full evidence, run 1',
    full2: 'Full evidence, run 2',
    full3: 'Full evidence, run 3',
    noCode: 'No code or steps',
    noNetwork: 'No network',
    noLogs: 'No console or stack',
  };
  const REMOVED = { noCode: ['code', 'steps'], noNetwork: ['network'], noLogs: ['console', 'stack'] };
  const VERDICTS = {
    correct: '✓ Correct cause',
    abstained: '✓ Correctly unknown',
    missed: '≠ Answered unknown',
    wrong: '≠ Wrong cause',
    overclaimed: '≠ Named a cause despite ambiguity',
  };

  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  const modeName = (mode) => MODES[mode] ?? mode;
  const methodName = (method) => METHODS[method] ?? method;
  const runName = (run) => `${methodName(run.method)} · ${modeName(run.mode)}`;
  const duration = (ms) => (ms < 1000 ? `${ms < 10 ? Number(ms.toFixed(2)) : Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const ratio = (value, total) => (total ? `${value} / ${total}` : '—');

  // All dynamic content goes through text nodes; no HTML strings are parsed.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name === 'onclick' || name === 'onchange') node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  // Joins one recorded response with the answer key.
  function analyse(set, run) {
    const groups = run.response.groups.map((g, i) => ({ ...g, name: `Group ${i + 1}`, cause: causeOf(g.cause) }));
    const groupOf = new Map(groups.flatMap((g) => g.ids.map((id) => [id, g])));
    const cases = set.key.cases.map((c, i) => {
      const cause = causeOf(c.cause);
      const own = [...new Set(c.ids.map((id) => groupOf.get(id)).filter(Boolean))];
      const given = c.ids.map((id) => groupOf.get(id)?.cause ?? 'unknown');
      let verdict;
      if (cause === 'unknown') verdict = given.every((x) => x === 'unknown') ? 'abstained' : 'overclaimed';
      else if (given.every((x) => x === cause)) verdict = 'correct';
      else verdict = given.includes('unknown') ? 'missed' : 'wrong';
      const grouping = [];
      if (own.length > 1) grouping.push(`split across ${own.length} groups`);
      if (own.some((g) => g.ids.some((id) => !c.ids.includes(id)))) grouping.push('grouped with another case');
      const causeOk = verdict === 'correct' || verdict === 'abstained';
      return { ...c, cause, name: `Case ${i + 1}`, groups: own, given, verdict, grouping, causeOk, mistake: !causeOk || grouping.length > 0 };
    });
    return { groupOf, cases };
  }

  // Builds one independent table and case explorer, so the two datasets are never mixed.
  function mount(root, set, prefix) {
    const modeOrder = Object.keys(MODES);
    const methodOrder = Object.keys(METHODS);
    const runs = [...set.runs].sort((a, b) => modeOrder.indexOf(a.mode) - modeOrder.indexOf(b.mode)
      || methodOrder.indexOf(a.method) - methodOrder.indexOf(b.method));
    const items = new Map(set.bundle.items.map((item) => [item.id, item]));
    const analyses = new Map(runs.map((run) => [run, analyse(set, run)]));
    const first = runs.find((r) => r.method === 'sonnet' && r.mode === 'full1') ?? runs[0];
    const state = { run: first, caseId: set.key.cases[0]?.id, item: null, mistakes: false };

    function choose(changes, reveal) {
      Object.assign(state, changes);
      render();
      if (reveal) {
        const detail = root.querySelector('.detail');
        detail.focus({ preventScroll: true });
        detail.scrollIntoView({ block: 'start' });
      }
    }

    function table() {
      const head = ['Method', 'Evidence', 'Known correct', 'Abstained', 'Missed as unknown', 'Pairs found / extra / missed', 'Pair F1', 'Time'];
      return el('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': 'All recorded rows' },
        el('table', { class: 'rows' },
          el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))),
          el('tbody', {}, runs.map((run, i) => {
            const s = run.score;
            return el('tr', { class: run === state.run ? 'active' : undefined },
              el('th', { scope: 'row' }, el('button', {
                type: 'button',
                class: 'link',
                'data-key': `${prefix}-row${i}`,
                'aria-pressed': String(run === state.run),
                'aria-label': `Inspect ${runName(run)}`,
                onclick: () => choose({ run }, true),
              }, methodName(run.method))),
              [modeName(run.mode), ratio(s.correct, s.labeled), ratio(s.abstained, s.ambiguous), s.missedKnown,
                `${s.tp} / ${s.fp} / ${s.fn}`, s.pairF1.toFixed(2), duration(run.ms)].map((v) => el('td', {}, String(v))));
          }))));
    }

    // Spread between the repeated full-evidence Sonnet runs.
    function variability() {
      const repeats = runs.filter((r) => r.method === 'sonnet' && /^full/.test(r.mode));
      if (repeats.length < 2) return null;
      const list = (title, value) => el('div', {}, el('dt', {}, title), el('dd', {}, repeats.map(value).join(' · ')));
      const changed = set.key.cases.map((c, i) => ({ c, i })).filter(({ i }) =>
        new Set(repeats.map((r) => analyses.get(r).cases[i].given.join())).size > 1);
      return el('div', { class: 'variability' },
        el('h3', {}, `Repeat variability: ${repeats.length} full Sonnet runs`),
        el('dl', {},
          list('Known correct', (r) => ratio(r.score.correct, r.score.labeled)),
          list('Abstained', (r) => ratio(r.score.abstained, r.score.ambiguous)),
          list('Pair F1', (r) => r.score.pairF1.toFixed(2)),
          list('Time', (r) => duration(r.ms))),
        el('p', {}, changed.length
          ? `Causes changed between runs in ${changed.length} of ${set.key.cases.length} cases:`
          : `All ${set.key.cases.length} cases got the same causes in every run. Grouping and wording may still differ.`),
        changed.length > 0 && el('div', { class: 'filters' }, changed.map(({ c, i }) => el('button', {
          type: 'button',
          'data-key': `${prefix}-changed${i}`,
          onclick: () => choose({ caseId: c.id, item: null, mistakes: false }, true),
        }, `Case ${i + 1}`))));
    }

    function picker(cases, shown) {
      return el('div', { class: 'rail' },
        el('label', { class: 'search' }, 'Answers from',
          el('select', {
            'data-key': `${prefix}-select`,
            onchange: (e) => choose({ run: runs[Number(e.target.value)] }),
          }, runs.map((run, i) => el('option', { value: i, selected: run === state.run }, runName(run))))),
        el('label', { class: 'check' },
          el('input', {
            type: 'checkbox',
            'data-key': `${prefix}-mistakes`,
            checked: state.mistakes,
            onchange: (e) => choose({ mistakes: e.target.checked }),
          }), 'Only mistakes (cause or grouping)'),
        el('p', { class: 'count', role: 'status' }, `${shown.length} of ${cases.length} cases shown`),
        el('ol', { class: 'cases' }, shown.map((c) => el('li', {}, el('button', {
          type: 'button',
          class: `case ${c.cause}`,
          'data-key': `${prefix}-case-${c.id}`,
          'aria-current': c.id === state.caseId ? 'true' : undefined,
          onclick: () => choose({ caseId: c.id, item: null }, window.innerWidth <= 820),
        }, el('span', {},
          el('strong', {}, `${c.name}: ${c.summary}`),
          el('span', { class: 'meta' },
            el('span', { class: 'kind' }, CAUSES[c.cause]),
            el('span', { class: c.causeOk ? 'flag ok' : 'flag' }, VERDICTS[c.verdict]),
            c.grouping.length > 0 && el('span', { class: 'flag' }, 'Grouping differs'))))))));
    }

    function evidence(item) {
      const removed = REMOVED[state.run.mode] ?? [];
      const has = (field) => !removed.includes(field) && item[field]?.length > 0;
      const block = (field, title, cls) => has(field) && el('div', { class: 'field' },
        el('h4', {}, title), el('pre', { class: cls, tabindex: '0' }, item[field]));
      const lines = (field, title, tag) => has(field) && el('div', { class: 'field' },
        el('h4', {}, title), el(tag, {}, item[field].map((v) => el('li', {}, v))));
      const attempts = item.attempts ?? [];
      return [
        removed.length > 0 && el('p', { class: 'removed' }, `Removed from this variant’s input, so hidden here: ${removed.join(' and ')}.`),
        el('div', { class: 'testhead' },
          el('h5', {}, item.title),
          el('div', { class: 'history' },
            attempts.map((a, i) => el('span', { class: `run ${a === 'pass' ? 'pass' : 'fail'}`, title: `Attempt ${i + 1}` }, a === 'pass' ? 'PASS' : 'FAIL')),
            el('span', {}, `Failed ${attempts.filter((a) => a === 'fail').length} of ${attempts.length}`))),
        block('error', 'Error', 'err'),
        block('code', 'Test code'),
        lines('steps', 'Steps', 'ol'),
        lines('network', 'Network', 'ul'),
        lines('console', 'Console', 'ul'),
        block('stack', 'Stack'),
      ];
    }

    // The same case under every recorded row.
    function acrossRows(current) {
      const index = set.key.cases.findIndex((c) => c.id === current.id);
      return el('details', { class: 'block across', open: state.across },
        el('summary', { 'data-key': `${prefix}-across`, onclick: () => { state.across = !state.across; } }, 'This case in every recorded row'),
        el('ul', {}, runs.map((run, i) => {
          const c = analyses.get(run).cases[index];
          return el('li', {}, el('button', {
            type: 'button',
            class: 'link',
            'data-key': `${prefix}-across${i}`,
            'aria-current': run === state.run ? 'true' : undefined,
            onclick: () => choose({ run }),
          }, runName(run)),
          el('span', { class: c.causeOk ? 'flag ok' : 'flag' }, `${VERDICTS[c.verdict]}${c.grouping.length ? ' · grouping differs' : ''}`),
          el('span', { class: 'time' }, duration(run.ms)));
        })));
    }

    function detail(current) {
      const box = el('article', { class: 'detail', tabindex: '-1', 'aria-live': 'polite' });
      if (!current) {
        box.append(el('h3', {}, 'No mistakes in this row.'), el('p', {}, 'Untick “Only mistakes” to browse every case.'));
        return box;
      }
      const ids = current.ids.filter((id) => items.has(id));
      const id = ids.includes(state.item) ? state.item : ids[0];
      const { groupOf, cases } = analyses.get(state.run);
      const group = groupOf.get(id);
      const problems = [];
      if (!current.causeOk) problems.push(VERDICTS[current.verdict].slice(2).toLowerCase());
      problems.push(...current.grouping);

      box.append(...[
        el('p', { class: 'eyebrow' }, `${current.name} · ${runName(state.run)} · ${duration(state.run.ms)}`),
        el('h3', {}, current.summary),
        el('div', { class: 'compare' },
          el('div', {}, el('h4', {}, `${methodName(state.run.method)} said`), current.groups.map((g) => el('p', { class: g.cause },
            el('span', { class: 'big' }, `${g.name}: ${CAUSES[g.cause]}`), g.hypothesis))),
          el('div', { class: current.cause }, el('h4', {}, current.cause === 'unknown' ? 'Expected answer' : 'Reference category'),
            el('span', { class: 'big' }, current.cause === 'unknown' ? 'Unknown (ambiguous)' : CAUSES[current.cause]),
            el('p', {}, current.summary)),
          el('div', { class: problems.length ? 'verdict off' : 'verdict' },
            problems.length ? `≠ Mistake: ${problems.join('; ')}.` : `${VERDICTS[current.verdict]}, and grouped as in the key.`)),
        current.groups.map((g) => {
          const others = cases.filter((c) => c.id !== current.id && c.ids.some((x) => g.ids.includes(x)));
          return el('div', { class: 'block' },
            el('h4', {}, `${g.name}: cited evidence`),
            el('ul', { class: 'quotes' }, (g.evidence ?? []).map((q) => el('li', {}, q))),
            others.length > 0 && el('p', { class: 'flag' }, `Also contains symptoms from ${others.map((c) => c.name).join(', ')}.`),
            el('div', { class: 'next' }, el('h4', {}, 'Next check'), el('p', {}, g.nextCheck || 'None given.')));
        }),
        acrossRows(current),
        el('div', { class: 'block' },
          el('h4', {}, 'Evidence for each symptom'),
          el('div', { class: 'tabs', role: 'group', 'aria-label': 'Symptoms in this case' }, ids.map((x, i) => el('button', {
            type: 'button',
            'data-key': `${prefix}-tab-${x}`,
            'aria-pressed': String(x === id),
            onclick: () => choose({ item: x }),
          }, `Symptom ${i + 1}`))),
          group && el('p', { class: 'eyebrow symptom' }, `This symptom is in ${group.name}: ${CAUSES[group.cause]}`),
          id !== undefined && evidence(items.get(id))),
      ].flat(Infinity).filter(Boolean));
      return box;
    }

    function render() {
      const focusKey = document.activeElement?.dataset?.key;
      const scroll = root.querySelector('.cases')?.scrollTop ?? 0;
      const tableScroll = root.querySelector('.tablewrap')?.scrollLeft ?? 0;
      const { cases } = analyses.get(state.run);
      const shown = cases.filter((c) => !state.mistakes || c.mistake);
      const current = shown.find((c) => c.id === state.caseId) ?? shown[0];
      if (current && current.id !== state.caseId) {
        state.caseId = current.id;
        state.item = null;
      }
      root.replaceChildren(...[
        table(),
        variability(),
        el('h3', { class: 'explore' }, 'Inspect a row, case by case'),
        el('div', { class: 'bench' }, picker(cases, shown), detail(current)),
      ].filter(Boolean));
      root.querySelector('.cases').scrollTop = scroll;
      root.querySelector('.tablewrap').scrollLeft = tableScroll;
      if (focusKey) root.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    }

    if (prefix === 'c') {
      for (const button of document.querySelectorAll('[data-example]')) {
        const run = runs.find(r => r.method === 'sonnet' && r.mode === button.dataset.example);
        button.addEventListener('click', () => choose({run, caseId:'a6979fb1', item:null, mistakes:false}, true));
      }
    }
    render();
  }

  const notice = document.querySelector('#notice');
  const data = window.CHALLENGE;
  for (const [name, prefix] of [['challenge', 'c'], ['upstream', 'u']]) {
    const root = document.querySelector(`#${name}-root`);
    try {
      if (!data?.[name]?.runs?.length) throw new Error(`No recorded ${name} rows`);
      mount(root, data[name], prefix);
    } catch (error) {
      console.error(error);
      root.replaceChildren();
      notice.textContent = 'Some recorded results are missing or do not match the expected format. Check docs/challenge-data.js.';
      notice.hidden = false;
    }
  }
})();
