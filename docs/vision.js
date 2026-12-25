(() => {
  'use strict';

  const CAUSES = { product: 'Product bug', test: 'Test problem', infrastructure: 'Infrastructure', unknown: 'Unknown' };
  const ARMS = [['text', 'Text only'], ['vision', 'Text + screenshot']];
  const METHODS = [['rules', 'Rules baseline (text only)'], ['text', 'Sonnet, text only'], ['vision', 'Sonnet, text + screenshot']];
  const DATASETS = {
    pairs: { name: 'Matched pairs', size: '4 pairs · 8 cases', unit: 'pair' },
    shop: { name: 'Shop regression suite', size: '15 known cases · 29 test histories', unit: 'failure' },
  };
  const TEXT_FIELDS = ['title', 'error', 'code', 'steps', 'network', 'console', 'stack', 'attempts'];

  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  const duration = (ms) => (!Number.isFinite(ms) ? '—' : ms < 1000 ? `${ms < 10 ? Number(ms.toFixed(2)) : Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // All dynamic content goes through text nodes; no HTML strings are parsed.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  /* ---------- Full-size screenshot dialog ---------- */

  const lightbox = document.querySelector('#lightbox');
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.close(); });

  function enlarge(src, label) {
    document.querySelector('#lightbox-title').textContent = label;
    const image = document.querySelector('#lightbox-image');
    image.src = src;
    image.alt = label;
    document.querySelector('#lightbox-link').href = src;
    lightbox.showModal();
  }

  /* ---------- Data model ---------- */

  function model(name, set) {
    const items = new Map(set.bundle.items.map((item) => [item.id, item]));
    const runs = Object.fromEntries(METHODS.map(([method]) => {
      const run = set.runs.find((r) => r.method === method);
      if (!run) return [method, null];
      const groups = run.response.groups.map((g, i) => ({ ...g, number: i + 1, cause: causeOf(g.cause) }));
      return [method, { ...run, groups, groupOf: new Map(groups.flatMap((g) => g.ids.map((id) => [id, g]))) }];
    }));
    if (!runs.text || !runs.vision) throw new Error(`Missing a model run in ${name}`);

    // Failures are numbered in answer-key order, so the numbers stay stable everywhere.
    const failures = [];
    const cases = set.key.cases.map((c, i) => {
      const entry = { ...c, cause: causeOf(c.cause), number: i + 1, failures: [] };
      for (const id of c.ids) {
        if (!items.has(id)) continue;
        const answer = (arm) => runs[arm].groupOf.get(id)?.cause ?? 'unknown';
        const failure = {
          id, item: items.get(id), case: entry, number: failures.length + 1,
          src: `frames/${name}/${encodeURIComponent(id)}.png`,
          changed: answer('text') !== answer('vision'),
        };
        entry.failures.push(failure);
        failures.push(failure);
      }
      return entry;
    }).filter((c) => c.failures.length);

    // A "unit" is what the visitor steps through: a matched pair, or one failing history.
    let units;
    if (name === 'pairs') {
      const byPair = new Map();
      for (const c of cases) byPair.set(c.pair, [...(byPair.get(c.pair) ?? []), ...c.failures]);
      units = [...byPair.values()].map((members, i) => ({ id: `pair-${i}`, number: i + 1, members, changed: members.some((f) => f.changed) }));
    } else {
      units = failures.map((f) => ({ id: f.id, number: f.number, members: [f], changed: f.changed }));
    }
    if (!units.length) throw new Error(`No cases in ${name}`);
    return { name, runs, cases, failures, units, byId: new Map(failures.map((f) => [f.id, f])) };
  }

  /* ---------- Comparison viewer ---------- */

  function viewer(root, models) {
    const announce = document.querySelector('#announce');
    const firstUnit = (m) => (m.units.find(u => u.members[0].case.pair === 'invoice-total')
      ?? m.units.find(u => u.changed) ?? m.units[0]).id;
    const state = {
      dataset: models.pairs ? 'pairs' : 'shop',
      unit: Object.fromEntries(Object.values(models).map((m) => [m.name, firstUnit(m)])),
      changedOnly: false,
      groupsOpen: false,
    };

    const data = () => models[state.dataset];
    const visible = () => data().units.filter((u) => !state.changedOnly || u.changed);
    const unitName = (u) => (state.dataset === 'pairs'
      ? `Pair ${u.number}: ${u.members[0].item.title}`
      : `Failure ${u.number}: ${u.members[0].item.title}`);

    function show(changes, reveal) {
      Object.assign(state, changes);
      const list = visible();
      if (list.length && !list.some((u) => u.id === state.unit[state.dataset])) state.unit[state.dataset] = list[0].id;
      render();
      const current = list.find((u) => u.id === state.unit[state.dataset]);
      announce.textContent = current ? `Showing ${unitName(current)}` : 'No diagnosis categories changed.';
      if (reveal) {
        const stage = root.querySelector('.stage');
        stage.focus({ preventScroll: true });
        stage.scrollIntoView({ block: 'start' });
      }
    }

    const open = (unitId, reveal = true) => {
      state.unit[state.dataset] = unitId;
      show({}, reveal);
    };

    function switcher() {
      return el('div', { class: 'datasets', role: 'group', 'aria-label': 'Dataset' },
        Object.values(models).map((m) => el('button', {
          type: 'button',
          'data-key': `set-${m.name}`,
          'aria-pressed': String(m.name === state.dataset),
          onclick: () => show({ dataset: m.name }),
        }, el('strong', {}, DATASETS[m.name].name), el('span', {}, DATASETS[m.name].size))));
    }

    function scoreboard() {
      const { runs } = data();
      return el('div', { class: 'scoreboard' },
        ARMS.map(([arm, label]) => el('p', { class: `tally ${arm}` },
          el('span', {}, label),
          el('b', {}, `${runs[arm].score.correct} / ${runs[arm].score.labeled}`),
          el('small', {}, 'correct · ' + runs[arm].score.missedKnown + ' unknown'))),
        el('p', { class: 'takeaway' }, state.dataset === 'pairs'
          ? 'Text alone left every case unresolved. With screenshots, Sonnet got six right, misread a scrolling page and left one address dialog unresolved.'
          : 'Both runs identified all 15 causes and grouped all 29 histories correctly. Screenshots added no measurable gain here.'));
    }

    function toolbar(list, current) {
      const index = list.findIndex((u) => u.id === current?.id);
      const { unit } = DATASETS[state.dataset];
      const step = (delta, label, key) => el('button', {
        type: 'button',
        class: 'step',
        'data-key': key,
        disabled: list.length < 2,
        onclick: () => open(list[(index + delta + list.length) % list.length].id, false),
      }, label);
      const option = (u, label) => el('option', { value: u.id, selected: u.id === current?.id }, `${label}${u.changed ? ' (changed)' : ''}`);
      const options = state.dataset === 'pairs'
        ? list.map((u) => option(u, unitName(u)))
        : data().cases.map((c) => {
          const own = list.filter((u) => u.members[0].case === c);
          return own.length > 0 && el('optgroup', { label: `Case ${c.number}: ${c.summary}` }, own.map((u) => option(u, unitName(u))));
        });
      return el('div', { class: 'toolbar' },
        step(-1, `← Previous ${unit}`, 'prev'),
        el('label', { class: 'jump' }, el('span', { class: 'sr-only' }, `Choose a ${unit}`),
          el('select', { 'data-key': 'jump', disabled: !list.length, onchange: (e) => open(e.target.value, false) }, options)),
        step(1, `Next ${unit} →`, 'next'),
        el('label', { class: 'check' },
          el('input', { type: 'checkbox', 'data-key': 'changed', checked: state.changedOnly, onchange: (e) => show({ changedOnly: e.target.checked }) }),
          'Only changed categories'));
    }

    function shot(failure, label) {
      const caption = `${label}: ${failure.item.title}`;
      const image = el('img', { src: failure.src, alt: `Screenshot at failure. ${caption}` });
      const button = el('button', {
        type: 'button',
        class: 'shot',
        'data-key': `shot-${failure.id}`,
        'aria-label': `View full size. ${caption}`,
        onclick: () => enlarge(failure.src, caption),
      }, image, el('span', { class: 'zoom', 'aria-hidden': 'true' }, 'Full size ⤢'));
      image.addEventListener('error', () => {
        button.disabled = true;
        button.replaceChildren(el('span', { class: 'missing' }, 'Screenshot unavailable'));
      });
      return el('figure', { class: 'frame' }, el('figcaption', {}, label), button);
    }

    function reference(c) {
      return el('div', { class: `reference ${c.cause}` },
        el('h4', {}, 'Answer key (not sent to the model)'),
        el('span', { class: 'big' }, c.cause === 'unknown' ? 'Unknown (ambiguous)' : CAUSES[c.cause]),
        el('p', {}, c.summary));
    }

    function grouping(failure, arm) {
      const group = data().runs[arm].groupOf.get(failure.id);
      const others = (group?.ids ?? []).filter((id) => id !== failure.id).map((id) => data().byId.get(id)).filter(Boolean);
      const missing = failure.case.failures.filter((f) => f.id !== failure.id && !group?.ids.includes(f.id));
      return el('div', { class: 'members' },
        el('h5', {}, 'Grouped with'),
        others.length
          ? el('ul', {}, others.map((f) => {
            const extra = f.case !== failure.case;
            return el('li', {}, el('button', {
              type: 'button',
              class: extra ? 'chip extra' : 'chip',
              'data-key': `${arm}-member-${f.id}`,
              'aria-label': `Open failure ${f.number}, ${extra ? 'from a different case' : 'from the same case'}`,
              onclick: () => open(f.id),
            }, `#${f.number}${extra ? ' ≠' : ''}`));
          }))
          : el('p', {}, 'No other failure.'),
        others.some((f) => f.case !== failure.case) && el('p', { class: 'flag' }, '≠ marks a failure from a different case.'),
        missing.length > 0 && el('p', { class: 'flag' }, `Missed from the same case: ${missing.map((f) => `#${f.number}`).join(', ')}.`));
    }

    function diagnosis(failure, arm, label) {
      const group = data().runs[arm].groupOf.get(failure.id);
      const cause = group?.cause ?? 'unknown';
      const right = cause === failure.case.cause;
      return el('div', { class: `diagnosis ${arm} ${cause}` },
        el('h4', {}, label),
        el('span', { class: 'big' }, CAUSES[cause]),
        el('p', { class: right ? 'flag ok' : 'flag' }, right ? '✓ Matches the answer key' : '≠ Differs from the answer key'),
        group ? [
          el('p', {}, group.hypothesis),
          el('div', { class: 'next' }, el('h5', {}, 'Next check'), el('p', {}, group.nextCheck || 'None given.')),
          el('details', {},
            el('summary', {}, 'Cited evidence'),
            el('ul', { class: 'quotes' }, [group.evidence ?? []].flat().map((q) => el('li', {}, q)))),
          state.dataset === 'shop' && grouping(failure, arm),
        ] : el('p', {}, 'No answer was recorded for this failure.'));
    }

    function evidence(item) {
      const field = (title, body) => el('div', { class: 'field' }, el('h4', {}, title), body);
      const block = (name, title, cls) => item[name]?.length > 0 && field(title, el('pre', { class: cls, tabindex: '0' }, item[name]));
      const lines = (name, title, tag) => item[name]?.length > 0 && field(title, el(tag, {}, item[name].map((v) => el('li', {}, v))));
      const attempts = item.attempts ?? [];
      return [
        el('div', { class: 'testhead' },
          el('h5', {}, item.title),
          el('div', { class: 'history' },
            attempts.map((a) => el('span', { class: `run ${a === 'pass' ? 'pass' : 'fail'}` }, a === 'pass' ? 'PASS' : 'FAIL')),
            el('span', {}, `Failed ${attempts.filter((a) => a === 'fail').length} of ${attempts.length}`))),
        block('error', 'Error', 'err'),
        block('code', 'Test code'),
        lines('steps', 'Steps', 'ol'),
        lines('network', 'Network', 'ul'),
        lines('console', 'Console', 'ul'),
        block('stack', 'Stack'),
      ];
    }

    function pairStage(unit) {
      const letter = (i) => String.fromCharCode(65 + i);
      const textOf = (f) => JSON.stringify(TEXT_FIELDS.map((k) => f.item[k] ?? null));
      const same = unit.members.every((f) => textOf(f) === textOf(unit.members[0]));
      return [
        el('h2', {}, `Pair ${unit.number}: ${unit.members[0].item.title}`),
        el('p', { class: 'shared' },
          el('b', {}, same ? 'Same text evidence, different screens.' : 'Note: the recorded text differs within this pair.'),
          same && el('code', {}, unit.members[0].item.error)),
        el('div', { class: 'shots' }, unit.members.map((f, i) => shot(f, `Screenshot ${letter(i)}`))),
        el('div', { class: 'sides' }, unit.members.map((f, i) => el('section', { class: 'side', 'aria-label': `Diagnoses for screenshot ${letter(i)}` },
          el('h3', {}, `Screenshot ${letter(i)}`, f.changed && el('span', { class: 'badge' }, 'Category changed')),
          reference(f.case),
          ARMS.map(([arm, label]) => diagnosis(f, arm, label))))),
        (same ? unit.members.slice(0, 1) : unit.members).map((f, i) => el('details', { class: 'block textbox' },
          el('summary', { 'data-key': `evidence-${i}` }, same ? 'Read the full text evidence shared by both' : `Read the text evidence for screenshot ${letter(i)}`),
          evidence(f.item))),
      ];
    }

    function shopStage(unit) {
      const failure = unit.members[0];
      const { case: c } = failure;
      return [
        el('p', { class: 'eyebrow' }, `Case ${c.number} of ${data().cases.length} · failure ${failure.number} of ${data().failures.length}`),
        el('h2', {}, failure.item.title, failure.changed && el('span', { class: 'badge' }, 'Category changed')),
        el('div', { class: 'split' },
          el('div', { class: 'visual' },
            shot(failure, `Failure ${failure.number}`),
            c.failures.length > 1 && el('div', { class: 'histories', role: 'group', 'aria-label': `Test histories in case ${c.number}` },
              c.failures.map((f) => el('button', {
                type: 'button',
                'data-key': `history-${f.id}`,
                'aria-pressed': String(f === failure),
                onclick: () => {
                  if (state.changedOnly && !f.changed) state.changedOnly = false;
                  open(f.id, false);
                },
              }, `#${f.number}${f.changed ? ' (changed)' : ''}`))),
            reference(c)),
          el('div', { class: 'answers' }, ARMS.map(([arm, label]) => diagnosis(failure, arm, label)))),
        el('details', { class: 'block textbox' },
          el('summary', { 'data-key': 'evidence' }, 'Read the text evidence for this failure'),
          evidence(failure.item)),
      ];
    }

    function browser(list, current) {
      return el('div', { class: 'browser' },
        el('h3', {}, state.dataset === 'pairs' ? 'All matched pairs' : 'All failing test histories'),
        el('p', { class: 'count' }, `${list.length} of ${data().units.length} shown`),
        el('ul', {}, list.map((u) => el('li', {}, el('button', {
          type: 'button',
          'data-key': `browse-${u.id}`,
          'aria-current': u.id === current?.id ? 'true' : undefined,
          onclick: () => open(u.id),
        },
        el('span', { class: 'thumbs' }, u.members.map((f) => el('img', { src: f.src, alt: '', loading: 'lazy' }))),
        el('strong', {}, unitName(u)),
        state.dataset === 'shop' && el('span', { class: 'meta' }, `Case ${u.members[0].case.number}`),
        u.changed && el('span', { class: 'badge' }, 'Category changed'))))));
    }

    function counts() {
      const { runs } = data();
      const grouped = state.dataset === 'shop';
      const head = ['Method', 'Known cases correct', 'Known cases answered unknown', ...(grouped ? ['Pairs found / extra / missed', 'Pair F1'] : []), 'Recorded time'];
      const row = ([method, label]) => {
        const run = runs[method];
        if (!run) return false;
        const s = run.score;
        const values = [`${s.correct} / ${s.labeled}`, s.missedKnown,
          ...(grouped ? [`${s.tp} / ${s.fp} / ${s.fn}`, Number.isFinite(s.pairF1) ? s.pairF1.toFixed(2) : '—'] : []), duration(run.ms)];
        return el('tr', {}, el('th', { scope: 'row' }, label), values.map((v) => el('td', {}, String(v))));
      };
      return el('div', { id: 'counts', class: 'counts' },
        el('h3', {}, `Raw counts: ${DATASETS[state.dataset].name}`),
        el('p', { class: 'sub' }, grouped
          ? 'A “pair” in this table means two failures placed in the same group.'
          : 'Each failure was diagnosed on its own, so grouping is not measured here. Each pair shares one text answer and gets two independent image answers.'),
        el('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': 'Raw counts' },
          el('table', {},
            el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))),
            el('tbody', {}, METHODS.map(row)))),
        grouped && el('details', { class: 'block allgroups', open: state.groupsOpen },
          el('summary', { 'data-key': 'allgroups', onclick: () => { state.groupsOpen = !state.groupsOpen; } }, 'Compare every group side by side'),
          el('p', {}, 'Each box is one group the model formed, labelled with its category. Numbers are failures; select one to open it.'),
          el('div', { class: 'groupcols' }, ARMS.map(([arm, label]) => el('div', {},
            el('h4', {}, `${label}: ${plural(runs[arm].groups.length, 'group')}`),
            el('ul', {}, runs[arm].groups.map((g) => el('li', { class: g.cause },
              el('b', {}, CAUSES[g.cause]),
              g.ids.map((id) => data().byId.get(id)).filter(Boolean).map((f) => el('button', {
                type: 'button',
                class: 'chip',
                'data-key': `${arm}-all-${f.id}`,
                'aria-label': `Open failure ${f.number}`,
                onclick: () => { state.changedOnly = false; open(f.id); },
              }, `#${f.number}`))))))))));
    }

    function render() {
      const focusKey = document.activeElement?.dataset?.key;
      const list = visible();
      const current = list.find((u) => u.id === state.unit[state.dataset]) ?? list[0];
      const stage = el('article', { class: 'stage', tabindex: '-1', 'aria-label': 'Selected comparison' },
        !current ? [
          el('h2', {}, 'No categories changed in this dataset.'),
          el('button', { type: 'button', class: 'link', 'data-key': 'clear', onclick: () => show({ changedOnly: false }) }, 'Show every case'),
        ] : (state.dataset === 'pairs' ? pairStage(current) : shopStage(current)).flat(Infinity).filter(Boolean));
      root.replaceChildren(switcher(), scoreboard(), toolbar(list, current), stage, browser(list, current), counts());
      if (focusKey) {
        const target = root.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
        if (target && !target.disabled) target.focus({ preventScroll: true });
      }
    }

    render();
  }

  /* ---------- CI incident archive (no model results) ---------- */

  function incidents(root, list) {
    const jobUrl = (repo, ref) => (/^[\w.-]+\/[\w.-]+$/.test(repo) && /^\d+$/.test(String(ref?.run)) && /^\d+$/.test(String(ref?.job))
      ? `https://github.com/${repo}/actions/runs/${ref.run}/job/${ref.job}`
      : null);
    const prose = (value) => (Array.isArray(value)
      ? el('ul', {}, value.map((v) => el('li', {}, String(v))))
      : el('p', {}, String(value ?? 'Not recorded.')));
    const source = (value) => (/^https:\/\/github\.com\//.test(value)
      ? el('p', {}, el('a', { href: value, rel: 'noopener noreferrer' }, 'View the fix on GitHub ↗'))
      : prose(value));
    const when = (at) => {
      const date = new Date(at);
      return Number.isNaN(date.getTime()) ? String(at ?? '') : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    };

    function step(incident, kind, label) {
      const ref = incident[kind] ?? {};
      const url = jobUrl(incident.repo, ref);
      return el('div', { class: `step ${kind}` },
        el('h4', {}, label),
        el('p', { class: 'stepname' }, ref.step),
        el('p', { class: 'eyebrow' }, `${when(ref.at)} · commit ${String(ref.sha ?? '').slice(0, 7)}`),
        url ? el('a', { href: url, rel: 'noopener noreferrer', 'aria-label': `${label} job log for ${incident.id}` }, `Open ${kind} job ↗`)
          : el('p', {}, 'Job link unavailable.'));
    }

    root.replaceChildren(...list.map((incident) => el('article', { class: 'incident' },
      el('p', { class: 'eyebrow' }, `${incident.repo} · ${incident.workflow} · ${incident.job}`),
      el('h3', {}, incident.summary),
      el('p', { class: 'recorded' }, el('b', {}, 'Recorded cause: '), CAUSES[incident.cause] ?? String(incident.cause)),
      el('div', { class: 'steps' }, step(incident, 'failed', 'Failed step'), step(incident, 'passed', 'Passed step')),
      el('div', { class: 'explain' },
        el('div', {}, el('h4', {}, 'Evidence'), prose(incident.evidence)),
        el('div', {}, el('h4', {}, 'Fix'), prose(incident.fix)),
        el('div', {}, el('h4', {}, 'Source'), source(incident.source))))));
  }

  /* ---------- Start ---------- */

  const notice = document.querySelector('#notice');
  const fail = (error) => {
    console.error(error);
    notice.textContent = 'Some recorded data is missing or does not match the expected format. Check docs/vision-data.js.';
    notice.hidden = false;
  };

  const source = window.VISION;
  const models = {};
  for (const name of Object.keys(DATASETS)) {
    try {
      models[name] = model(name, source[name]);
    } catch (error) {
      fail(error);
    }
  }
  if (Object.keys(models).length) {
    try {
      viewer(document.querySelector('#vision-root'), models);
    } catch (error) {
      fail(error);
    }
  }

  const archive = document.querySelector('#incidents-root');
  try {
    if (!source?.incidents?.length) archive.replaceChildren(el('p', {}, 'No incidents are recorded.'));
    else incidents(archive, source.incidents);
  } catch (error) {
    fail(error);
  }

  // Content rendered above an anchor moves it, so restore the requested position.
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
})();
