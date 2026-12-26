// Static replay of recorded CI investigations. Reads window.CI from ci-data.js.
(() => {
  'use strict';

  const CAUSES = {
    product: 'Problem in the code',
    test: 'Problem in the test',
    infrastructure: 'Problem in the CI setup',
    unknown: 'Unknown'
  };
  const METHODS = [
    { key: 'agent', name: 'Step-by-step agent', how: 'Asks for pieces of the log, then answers.' },
    { key: 'direct', name: 'One-shot answer', how: 'Same model, given all the evidence at once.' }
  ];
  const VERDICTS = { correct: '✓ Correct type', wrong: '✗ Wrong type', unknown: '? Answered “unknown”' };
  const TOOLS = { diagnostic: 'Error lines', context: 'Surrounding log lines', environment: 'Machine and tool details' };
  const KINDS = ['correct', 'wrong', 'unknown'];
  // "original" and "new" (the v1.5 additions) form the fixed baseline. Any other case is an extension.
  const COHORTS = [
    { key: 'original', name: 'Original', tag: 'original case', baseline: true },
    { key: 'new', name: 'v1.5 additions', tag: 'v1.5 case', baseline: true },
    { key: 'extension', name: 'v1.7 additions', tag: 'v1.7 case', baseline: false }
  ];
  const cohortOf = (entry) => COHORTS.find((c) => c.baseline && c.key === entry.cohort) || COHORTS[2];

  const $ = (selector) => document.querySelector(selector);

  // All dynamic content goes through text nodes; no HTML strings are parsed.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);
  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  const duration = (ms) => (!Number.isFinite(ms) ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const lines = (value, key) => el('pre', { 'data-key': key, tabindex: '0' }, list(value).join('\n') || '(nothing returned)');
  const link = (href, text, key) => el('a', { href, 'data-key': key, rel: 'noopener noreferrer' }, `${text} ↗`);

  // The group that covers this case; a missing answer counts as "unknown".
  function answerOf(entry, method) {
    const groups = list(entry[method]?.response?.groups);
    return groups.find((g) => list(g.ids).includes(entry.input.id)) || groups[0] || {};
  }

  function verdictOf(entry, method) {
    const said = causeOf(answerOf(entry, method).cause);
    if (said === causeOf(entry.record.cause)) return 'correct';
    return said === 'unknown' ? 'unknown' : 'wrong';
  }

  const title = (entry) => `${entry.record.repo}: ${entry.record.summary}`;

  function glance(entry) {
    const card = (label, cause, key, extra) => el('li', { class: cause, 'data-key': key },
      el('span', {}, label), el('b', {}, CAUSES[cause]), extra && el('span', {}, extra));
    return el('ul', { class: 'glance' },
      METHODS.map((m) => card(`${m.name} says`, causeOf(answerOf(entry, m.key).cause), `glance-${m.key}`, VERDICTS[verdictOf(entry, m.key)])),
      card('Reference, from the later fix', causeOf(entry.record.cause), 'glance-reference'));
  }

  function trail(entry) {
    const steps = list(entry.agent?.steps);
    if (!steps.length) return el('p', { 'data-key': 'no-steps' }, 'The agent requested no extra log pieces in this case.');
    return el('ol', { class: 'trail', 'data-key': 'trail' }, steps.map((step, i) =>
      el('li', { 'data-key': `step-${i + 1}` },
        el('p', {}, el('span', { class: 'round' }, `Round ${step.round}`), el('b', {}, `Asked for: ${TOOLS[step.tool] || step.tool}`)),
        el('p', {}, `Its reason: ${step.reason || 'none given'}`),
        el('details', { open: i === 0 },
          el('summary', {}, 'What it got back'),
          lines(step.result, 'step-result')))));
  }

  function answer(entry, method) {
    const group = answerOf(entry, method.key);
    const cause = causeOf(group.cause);
    const verdict = verdictOf(entry, method.key);
    const evidence = list(group.evidence);
    return el('section', { class: `answer ${cause}`, 'data-key': `answer-${method.key}` },
      el('h4', {}, method.name),
      el('p', {}, method.how),
      el('strong', { class: 'big' }, CAUSES[cause]),
      el('p', { class: `verdict-line ${verdict === 'unknown' ? 'unknown-verdict' : verdict}`, 'data-key': `verdict-${method.key}`, 'data-verdict': verdict }, VERDICTS[verdict]),
      el('p', {}, group.hypothesis || 'No explanation recorded.'),
      evidence.length > 0 && [el('h4', {}, 'Evidence it cited'), el('ul', {}, evidence.map((e) => el('li', {}, e)))],
      group.nextCheck && [el('h4', {}, 'Suggested next check'), el('p', {}, group.nextCheck)],
      el('p', { class: 'time', 'data-key': `time-${method.key}`, 'data-ms': String(entry[method.key]?.ms) },
        `Model time: ${duration(entry[method.key]?.ms)}`));
  }

  function reference(entry) {
    const { record } = entry;
    const cause = causeOf(record.cause);
    const jobUrl = (side) => `https://github.com/${record.repo}/actions/runs/${record[side].run}/job/${record[side].job}`;
    const source = String(record.source);
    return el('section', { class: `reference ${cause}`, 'data-key': 'reference' },
      el('h4', {}, 'Reference based on the later change and passing job. Withheld from the model.'),
      el('strong', { class: 'big' }, CAUSES[cause]),
      el('p', {}, record.evidence),
      el('p', {}, el('b', {}, 'Fix: '), record.fix),
      el('ul', { class: 'links' },
        el('li', {}, link(jobUrl('failed'), 'Failed job', 'failed-job-link')),
        el('li', {}, link(jobUrl('passed'), 'Later passing job', 'passed-job-link')),
        source.startsWith('https://github.com/') &&
          el('li', {}, link(source, source.includes('/pull/') ? 'Upstream pull request' : 'Upstream commit', 'fix-link'))));
  }

  function renderCase(entry) {
    const { record, input } = entry;
    const node = $('#case');
    node.setAttribute('data-case', record.id);
    node.replaceChildren(
      el('p', { class: 'eyebrow' }, `${record.repo} · ${record.workflow} / ${record.job} · `,
        el('span', { 'data-key': 'cohort', 'data-cohort': cohortOf(entry).key }, cohortOf(entry).tag)),
      el('h2', { 'data-key': 'case-title' }, record.summary),
      el('p', { class: 'failed-step' }, el('span', { class: 'red' }, 'FAILED STEP'),
        el('code', { 'data-key': 'failed-step' }, input.step || record.failed.step)),
      lines(list(input.diagnostic).slice(0, 4), 'log-preview'),
      glance(entry),
      el('h3', {}, '1. How the agent chose what to read'),
      trail(entry),
      el('h3', {}, '2. Two ways of asking the same model'),
      el('div', { class: 'answers' }, METHODS.map((m) => answer(entry, m))),
      el('details', { 'data-key': 'all-evidence' },
        el('summary', {}, 'See all the evidence the one-shot answer received'),
        [['diagnostic', input.diagnostic], ['context', input.context], ['environment', input.environment]]
          .map(([name, value]) => [el('h4', {}, TOOLS[name]), lines(value, `evidence-${name}`)])),
      el('h3', {}, '3. What the maintainers changed'),
      reference(entry),
      el('aside', { class: 'note', 'data-key': 'note' },
        el('h4', {}, 'What to notice'),
        el('p', {}, entry.note || 'No note.')));
  }

  function tally(cases, method) {
    const counts = { correct: 0, wrong: 0, unknown: 0 };
    for (const entry of cases) counts[verdictOf(entry, method)] += 1;
    return counts;
  }

  // Summed model time, or NaN when any case has no recorded time.
  function modelTime(cases, method) {
    const times = cases.map((c) => c[method]?.ms);
    return times.every(Number.isFinite) ? times.reduce((a, b) => a + b, 0) : NaN;
  }

  const plural = (count) => `${count} ${count === 1 ? 'case' : 'cases'}`;

  // One row per cohort that has cases. The baseline subtotal appears once extension cases exist.
  function cohortRows(cases) {
    const members = (test) => cases.filter((c) => test(cohortOf(c)));
    const rows = COHORTS.map((cohort) => ({ ...cohort, cases: members((c) => c === cohort) }));
    const [extension] = rows.splice(2);
    if (extension.cases.length) {
      rows.push({ key: 'baseline', name: 'Baseline subtotal', subtotal: true, cases: members((c) => c.baseline) }, extension);
    }
    return rows.filter((row) => row.cases.length);
  }

  function cohortTable(cases, method) {
    const key = (row, part) => `cohort-${method.key}-${row.key}${part ? `-${part}` : ''}`;
    return el('table', { class: 'cohorts', 'data-key': `cohorts-${method.key}` },
      el('caption', {}, 'By cohort'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Cohort'), KINDS.map((kind) => el('th', { scope: 'col' }, kind)))),
      el('tbody', {}, cohortRows(cases).map((row) => {
        const counts = tally(row.cases, method.key);
        const ms = modelTime(row.cases, method.key);
        return el('tr', { class: row.subtotal && 'subtotal', 'data-key': key(row) },
          el('th', { scope: 'row' }, row.name,
            el('span', { class: 'time', 'data-key': key(row, 'time'), 'data-cases': String(row.cases.length), 'data-ms': String(ms) },
              `${plural(row.cases.length)} · ${duration(ms)}`)),
          KINDS.map((kind) => el('td', { 'data-key': key(row, kind) }, String(counts[kind]))));
      })));
  }

  function renderScores(cases) {
    $('#scores').replaceChildren(el('div', { class: 'scoregrid' }, METHODS.map((m) => {
      const counts = tally(cases, m.key);
      const total = modelTime(cases, m.key);
      return el('section', { class: 'scorecard', 'data-key': `score-${m.key}` },
        el('h3', {}, m.name),
        el('dl', { class: 'tally' }, KINDS.map((kind) =>
          el('div', {}, el('dt', {}, kind), el('dd', { 'data-key': `score-${m.key}-${kind}` }, String(counts[kind]))))),
        el('p', { class: 'time', 'data-key': `score-${m.key}-time`, 'data-cases': String(cases.length), 'data-ms': String(total) },
          `${plural(cases.length)} · ${duration(total)} total model time · ${duration(total / cases.length)} per case`),
        cohortTable(cases, m));
    })));
  }

  // The headline numbers under the introduction, computed from the same cases as the scores.
  function renderSummary(cases) {
    const node = $('#summary');
    if (!node) return;
    const [agent, direct] = METHODS.map((m) => ({ correct: tally(cases, m.key).correct, ms: modelTime(cases, m.key) }));
    const score = agent.correct === direct.correct
      ? `Both methods got ${agent.correct} of ${cases.length} categories right.`
      : `The agent got ${agent.correct} of ${cases.length} categories right. Reading all excerpts at once got ${direct.correct}.`;
    node.textContent = `${score} The agent took ${duration(agent.ms)} of model time in total. Reading all excerpts at once took ${duration(direct.ms)}.`;
    for (const [name, value] of [['cases', cases.length], ['agent-correct', agent.correct], ['direct-correct', direct.correct],
      ['agent-ms', agent.ms], ['direct-ms', direct.ms]]) node.setAttribute(`data-${name}`, String(value));
  }

  function start() {
    const cases = window.CI?.cases;
    if (!Array.isArray(cases) || !cases.length) throw new Error('No recorded cases');

    const select = $('#case-select');
    select.replaceChildren(...cases.map((c, i) => el('option', { value: String(i) }, title(c))));

    let index = 0;
    const show = (next, announce = true) => {
      index = Math.min(Math.max(next, 0), cases.length - 1);
      select.value = String(index);
      $('#position').textContent = `${index + 1} of ${cases.length}`;
      $('#prev').disabled = index === 0;
      $('#next').disabled = index === cases.length - 1;
      renderCase(cases[index]);
      if (announce && location.protocol !== 'file:') history.replaceState(null,'','#'+cases[index].record.id);
      if (announce) $('#announce').textContent = `Showing case ${index + 1} of ${cases.length}: ${title(cases[index])}`;
    };

    select.addEventListener('change', () => show(Number(select.value)));
    $('#prev').addEventListener('click', () => show(index - 1));
    $('#next').addEventListener('click', () => show(index + 1));

    renderScores(cases);
    renderSummary(cases);
    const selected = cases.findIndex(entry => entry.record.id === location.hash.slice(1));
    show(selected < 0 ? 0 : selected, false);
    $('#app').hidden = false;
  }

  try {
    start();
  } catch (error) {
    console.error(error);
    const notice = $('#notice');
    notice.textContent = 'The recorded cases could not be loaded.';
    notice.hidden = false;
  }
})();
