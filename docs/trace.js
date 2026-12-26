(() => {
  'use strict';

  const CAUSES = { product: 'Product bug', test: 'Test problem', infrastructure: 'Infrastructure', unknown: 'Unknown' };
  const TOOLS = { screen: 'Screenshot', network: 'Network requests', console: 'Browser console', dom: 'Page structure (DOM)', actions: 'Test actions' };
  const METHODS = [['rules', 'Rules baseline (text only)'], ['text', 'Sonnet, text only'], ['vision', 'Sonnet, text + screenshot'], ['agent', 'Sonnet agent, chooses tools']];
  const SETS = {
    pairs: { name: 'Matched pairs', size: '8 separate investigations' },
    shop: { name: 'Shop regression suite', size: '1 investigation, grouped answers' },
  };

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
    const agent = set.runs.find((r) => r.method === 'agent');
    if (!agent) throw new Error(`Missing the agent run in ${name}`);

    // Failures are numbered in answer-key order, matching the screenshot page.
    const byId = new Map();
    const cases = set.key.cases.map((c, i) => {
      const entry = { ...c, cause: causeOf(c.cause), number: i + 1, failures: [] };
      for (const id of c.ids) {
        if (!items.has(id)) continue;
        const failure = { id, item: items.get(id), case: entry, number: byId.size + 1 };
        entry.failures.push(failure);
        byId.set(id, failure);
      }
      return entry;
    });
    if (!byId.size) throw new Error(`No cases in ${name}`);

    const groups = agent.response.groups.map((g) => ({ ...g, cause: causeOf(g.cause), members: g.ids.map((id) => byId.get(id)).filter(Boolean) }))
      .filter((g) => g.members.length);
    const groupOf = new Map(groups.flatMap((g) => g.members.map((f) => [f.id, g])));
    for (const f of byId.values()) {
      if (groupOf.has(f.id)) continue;
      const group = { cause: 'unknown', members: [f], unanswered: true };
      groups.push(group);
      groupOf.set(f.id, group);
    }

    // A pair-set example is one failure; a shop example is one group the agent formed.
    const examples = name === 'pairs'
      ? [...byId.values()].map((f) => ({ key: `example-${f.id}`, members: [f], group: groupOf.get(f.id) }))
      : groups.map((g, i) => ({ key: `group-${i + 1}`, members: g.members, group: g }));

    examples.forEach((example, i) => {
      const { group, members } = example;
      example.number = i + 1;
      const problems = [];
      if (members.some((f) => f.case.cause !== group.cause)) problems.push(group.cause === 'unknown' ? 'Unresolved' : 'Cause differs');
      if (name === 'shop') {
        if (new Set(members.map((f) => f.case)).size > 1) problems.push('Mixes separate cases');
        if (members.some((f) => f.case.failures.some((other) => groupOf.get(other.id) !== group))) problems.push('Splits a case');
      }
      example.problems = problems;
    });

    return { name, set, byId, cases, groupOf, examples };
  }

  function episodeFor(data, id) {
    return data.set.episodes.find((e) => e.ids.includes(id));
  }

  /* ---------- Replay viewer ---------- */

  function viewer(root, models) {
    const announce = document.querySelector('#announce');

    function initial(data) {
      const usesScreen = (ex) => episodeFor(data, ex.members[0].id)?.steps.some((s) => s.tool === 'screen');
      const address = data.examples.filter((ex) => ex.members[0].case.pair === 'address-dialog');
      return address.find(usesScreen) ?? data.examples.find(usesScreen) ?? address[0] ?? data.examples[0];
    }

    const state = { set: models.pairs ? 'pairs' : 'shop', picks: {} };
    for (const data of Object.values(models)) {
      const example = initial(data);
      state.picks[data.name] = { example: example.key, id: example.members[0].id, shown: 1, all: false };
    }

    const data = () => models[state.set];
    const pick = () => state.picks[state.set];
    const example = () => data().examples.find((ex) => ex.key === pick().example) ?? data().examples[0];
    const label = (ex) => (state.set === 'pairs'
      ? `Failure ${ex.members[0].number}: ${ex.members[0].item.title}`
      : `Group ${ex.number}: ${ex.members[0].item.title}`);

    function update(changes, message) {
      Object.assign(pick(), changes);
      render();
      if (message) announce.textContent = message;
    }

    function openExample(next, id) {
      // The shop suite has one shared investigation, so its replay position is kept.
      const keep = state.set === 'shop';
      update({
        example: next.key,
        id: id ?? next.members[0].id,
        shown: keep ? pick().shown : 1,
        all: keep && pick().all,
      }, `Showing ${label(next)}`);
    }

    function openFailure(id) {
      const target = data().examples.find((ex) => ex.members.some((f) => f.id === id));
      if (!target) return;
      openExample(target, id);
      root.querySelector('.detail').scrollIntoView({ block: 'start' });
      root.querySelector('.detail').focus({ preventScroll: true });
    }

    function switcher() {
      return el('div', { class: 'datasets', role: 'group', 'aria-label': 'Set of examples' },
        Object.values(models).map((m) => el('button', {
          type: 'button',
          'data-key': `set-${m.name}`,
          'aria-pressed': String(m.name === state.set),
          onclick: () => { state.set = m.name; render(); announce.textContent = `Showing ${SETS[m.name].name}`; },
        }, el('strong', {}, SETS[m.name].name), el('span', {}, SETS[m.name].size))));
    }

    function sidebar(current) {
      const { examples } = data();
      const off = examples.filter((ex) => ex.problems.length).length;
      const shop = state.set === 'shop';
      return el('aside', { class: 'examples', 'aria-label': 'All examples' },
        el('h2', {}, shop ? 'All answer groups' : 'All examples'),
        el('p', { class: 'count' }, `${plural(examples.length, shop ? 'group' : 'example')} · ${off} unmatched`),
        el('ul', { class: 'cases' }, examples.map((ex) => el('li', {}, el('button', {
          type: 'button',
          class: `case ${ex.group.cause}`,
          'data-key': ex.key,
          'aria-current': ex === current ? 'true' : undefined,
          onclick: () => openExample(ex),
        },
        el('span', {},
          el('strong', {}, label(ex)),
          el('span', { class: 'meta' },
            el('span', { class: 'kind' }, CAUSES[ex.group.cause]),
            shop && el('span', {}, plural(ex.members.length, 'failure')),
            el('span', { class: ex.problems.length ? 'flag' : 'flag ok' }, ex.problems.length ? `≠ ${ex.problems.join(', ')}` : '✓ Matches'))))))));
    }

    function textEvidence(item) {
      const field = (title, body) => el('div', { class: 'field' }, el('h4', {}, title), body);
      const block = (name, title, cls) => item[name]?.length > 0 && field(title, el('pre', { class: cls, tabindex: '0' }, item[name]));
      const lines = (name, title, tag) => item[name]?.length > 0 && field(title, el(tag, {}, item[name].map((v) => el('li', {}, v))));
      return [
        block('code', 'Test code'),
        lines('steps', 'Steps', 'ol'),
        lines('network', 'Network', 'ul'),
        lines('console', 'Console', 'ul'),
        block('stack', 'Stack'),
      ];
    }

    function start(failure) {
      const { item } = failure;
      const attempts = item.attempts ?? [];
      return [
        el('h3', {}, 'Where the agent starts'),
        el('div', { class: 'history' },
          attempts.map((a) => el('span', { class: `run ${a === 'pass' ? 'pass' : 'fail'}` }, a === 'pass' ? 'PASS' : 'FAIL')),
          el('span', {}, `Failed ${attempts.filter((a) => a === 'fail').length} of ${plural(attempts.length, 'attempt')}`)),
        el('div', { class: 'field' }, el('h4', {}, 'Error reported by the test'), el('pre', { class: 'err', tabindex: '0' }, item.error ?? 'Not recorded.')),
        el('details', { class: 'field' },
          el('summary', { 'data-key': 'evidence' }, 'Read the rest of the text report'),
          textEvidence(item)),
      ];
    }

    function screenshot(failure, index) {
      const src = `./frames/${state.set}/${encodeURIComponent(failure.id)}.png`;
      const caption = `Screenshot of failure ${failure.number}: ${failure.item.title}`;
      const image = el('img', { src, alt: caption });
      const button = el('button', {
        type: 'button',
        class: 'shot',
        'data-key': `shot-${index}`,
        'aria-label': `View full size. ${caption}`,
        onclick: () => enlarge(src, caption),
      }, image, el('span', { class: 'zoom', 'aria-hidden': 'true' }, 'Full size ⤢'));
      image.addEventListener('error', () => {
        button.disabled = true;
        button.replaceChildren(el('span', { class: 'missing' }, 'Screenshot unavailable'));
      });
      return button;
    }

    function call(step, index, total, current) {
      const failure = data().byId.get(step.id);
      const here = current.members.some((f) => f.id === step.id);
      const who = failure ? `failure ${failure.number}` : 'an unlisted failure';
      let result;
      if (step.tool === 'screen') result = failure ? screenshot(failure, index) : el('p', {}, 'Screenshot unavailable.');
      else if (step.result?.length) result = el('pre', { tabindex: '0' }, step.result.join('\n'));
      else result = el('p', {}, 'Nothing was recorded.');
      return el('li', { class: here ? 'call' : 'call elsewhere' },
        el('details', { open: pick().all || index === pick().shown - 1 },
          el('summary', { 'data-key': `step-${index}` },
            el('small', {}, `Round ${step.round} · ${index + 1}/${total}`),
            `${TOOLS[step.tool] ?? step.tool} for ${who}`),
          state.set === 'shop' && failure && el('p', { class: 'about' },
            `${failure.item.title}. `,
            here ? 'In the selected group.' : el('button', {
              type: 'button', class: 'link', 'data-key': `step-group-${index}`, onclick: () => openFailure(failure.id),
            }, 'In another group. Open it.')),
          el('p', { class: 'reason' }, el('b', {}, 'Why it asked: '), step.reason || 'No reason recorded.'),
          el('h5', {}, 'What came back'),
          result));
    }

    function trail(current) {
      const episode = episodeFor(data(), pick().id);
      const title = el('h3', { 'data-key': 'trail', tabindex: '-1' }, state.set === 'shop' ? 'The whole shop investigation' : 'What the agent asked to see');
      if (!episode) return [title, el('p', {}, 'No investigation was recorded for this failure.')];
      const total = episode.steps.length;
      const shown = pick().all ? total : Math.min(pick().shown, total);
      const move = (next) => update({ shown: next, all: false }, `Showing ${next} of ${total} requests`);
      const control = (key, text, disabled, onclick, cls = 'button') => el('button', { type: 'button', class: cls, 'data-key': key, disabled, onclick }, text);
      return [
        title,
        state.set === 'shop' && el('p', { class: 'sub' }, 'One investigation covered every shop failure, so requests for other groups appear too. A dashed line marks them.'),
        el('p', { class: 'progress', 'data-key': 'progress' }, total
          ? `${shown} of ${plural(total, 'request')} shown · model time ${duration(episode.ms)}`
          : `No extra facts requested: the agent decided from the text report · model time ${duration(episode.ms)}`),
        episode.repairs > 0 && el('p', { class: 'sub' }, 'One extra call fixed JSON punctuation in the final answer. All field values stayed identical. Time includes the retry.'),
        el('ol', { class: 'trail' }, episode.steps.slice(0, shown).map((s, i) => call(s, i, total, current))),
        total > 0 && el('div', { class: 'controls' },
          control('next-step', 'Next request →', shown >= total, () => move(shown + 1), 'button main'),
          control('prev-step', '← Back', shown <= 0, () => move(shown - 1)),
          control('all-steps', 'Show all', pick().all, () => update({ shown: total, all: true }, `Showing all ${total} requests`)),
          control('restart', 'Start over', shown <= 0, () => move(0))),
      ];
    }

    function reference(c, current) {
      const inGroup = current.members.filter((f) => f.case === c);
      const missed = c.failures.filter((f) => data().groupOf.get(f.id) !== current.group);
      return el('div', { class: `reference ${c.cause}` },
        el('h4', {}, 'Answer key (hidden from the agent)'),
        el('span', { class: 'big' }, c.cause === 'unknown' ? 'Unknown (ambiguous)' : CAUSES[c.cause]),
        el('p', {}, c.summary),
        state.set === 'shop' && el('p', { class: 'eyebrow' }, `Case ${c.number}: ${inGroup.map((f) => `#${f.number}`).join(', ')}`),
        state.set === 'shop' && missed.length > 0 && el('p', { class: 'flag' }, `Left out of this group: ${missed.map((f) => `#${f.number}`).join(', ')}`));
    }

    function answer(current) {
      const { group, problems } = current;
      const cases = [...new Set(current.members.map((f) => f.case))];
      return [
        el('h3', {}, 'Final answer'),
        el('p', { class: problems.length ? 'flag' : 'flag ok', 'data-key': 'outcome' }, problems.length
          ? `${problems.join(', ')}.`
          : state.set === 'shop' ? '✓ Cause and grouping match the answer key.' : '✓ Cause matches the answer key.'),
        el('div', { class: 'verdicts' },
          el('div', { class: `answer ${group.cause}`, 'data-key': 'answer' },
            el('h4', {}, 'Agent’s conclusion'),
            el('span', { class: 'big' }, CAUSES[group.cause]),
            group.unanswered ? el('p', {}, 'No answer was recorded for this failure.') : [
              el('p', {}, group.hypothesis),
              el('div', { class: 'next' }, el('h5', {}, 'Suggested next check'), el('p', {}, group.nextCheck || 'None given.')),
              el('details', {},
                el('summary', { 'data-key': 'cited' }, 'Cited evidence'),
                el('ul', { class: 'quotes' }, [group.evidence ?? []].flat().map((q) => el('li', {}, q)))),
            ]),
          el('div', { 'data-key': 'reference' }, cases.map((c) => reference(c, current)))),
      ];
    }

    function detail(current) {
      const failure = data().byId.get(pick().id) ?? current.members[0];
      const { examples } = data();
      const index = examples.indexOf(current);
      const pager = (delta, key, text) => el('button', {
        type: 'button', class: 'button', 'data-key': key, disabled: examples.length < 2,
        onclick: () => openExample(examples[(index + delta + examples.length) % examples.length]),
      }, text);
      return el('article', { class: 'detail', tabindex: '-1', 'aria-label': 'Selected investigation' },
        el('div', { class: 'pager' }, pager(-1, 'prev-example', '← Previous'), pager(1, 'next-example', 'Next →')),
        el('p', { class: 'eyebrow' }, state.set === 'shop'
          ? `Group ${current.number} of ${examples.length} · ${plural(current.members.length, 'failure')}`
          : `Example ${current.number} of ${examples.length}`),
        el('h2', {}, failure.item.title),
        state.set === 'shop' && el('div', { class: 'members', role: 'group', 'aria-label': 'Failures in this group' },
          current.members.map((f) => el('button', {
            type: 'button', class: 'chip', 'data-key': `member-${f.id}`, 'aria-pressed': String(f === failure),
            onclick: () => update({ id: f.id }, `Showing failure ${f.number}`),
          }, `#${f.number}`))),
        start(failure),
        trail(current),
        answer(current));
    }

    function render() {
      const focusKey = document.activeElement?.dataset?.key;
      const listTop = root.querySelector('.cases')?.scrollTop ?? 0;
      const listSet = root.dataset.set;
      const current = example();
      root.dataset.set = state.set;
      root.replaceChildren(switcher(), el('div', { class: 'bench' }, sidebar(current), detail(current)));
      if (listSet === state.set) root.querySelector('.cases').scrollTop = listTop;
      if (focusKey) {
        let target = root.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
        if (!target || target.disabled) target = root.querySelector('[data-key="trail"]');
        target?.focus({ preventScroll: true });
      }
    }

    render();
  }

  /* ---------- Comparison tables ---------- */

  function table(name, set) {
    const shop = name === 'shop';
    const head = ['Method', 'Known cases correct', 'Known cases answered unknown', ...(shop ? ['Grouping pair F1'] : []), 'Model time', 'Cost'];
    const row = ([method, title]) => {
      const run = set.runs.find((r) => r.method === method);
      if (!run) return false;
      const s = run.score;
      const values = [`${s.correct} / ${s.labeled}`, s.missedKnown,
        ...(shop ? [Number.isFinite(s.pairF1) ? s.pairF1.toFixed(2) : '—'] : []),
        duration(run.ms), method === 'rules' ? 'No model call' : 'Unavailable (subscription)'];
      return el('tr', { 'data-key': `row-${name}-${method}` }, el('th', { scope: 'row' }, title), values.map((v) => el('td', {}, String(v))));
    };
    return el('div', { class: 'settable', 'data-key': `table-${name}` },
      el('h3', {}, SETS[name].name),
      el('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': `${SETS[name].name} comparison` },
        el('table', {},
          el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))),
          el('tbody', {}, METHODS.map(row)))),
      el('p', { class: 'sub' }, shop
        ? 'Grouping pair F1 scores which failures were placed together: 1.00 means every grouping matches the answer key. Model time is cumulative and includes startup.'
        : 'Each image and agent investigation ran separately. Text alone used four shared prompts for eight cases. Times include startup across calls.'));
  }

  /* ---------- Start ---------- */

  const notice = document.querySelector('#notice');
  const fail = (error) => {
    console.error(error);
    notice.textContent = 'Some recorded data is missing or does not match the expected format. Check docs/trace-data.js.';
    notice.hidden = false;
  };

  const source = window.TRACE;
  const models = {};
  const tables = document.querySelector('#tables-root');
  for (const name of Object.keys(SETS)) {
    try {
      models[name] = model(name, source[name]);
      tables.append(table(name, source[name]));
    } catch (error) {
      fail(error);
    }
  }
  if (Object.keys(models).length) {
    try {
      viewer(document.querySelector('#trace-root'), models);
    } catch (error) {
      fail(error);
    }
  }

  // Content rendered above an anchor moves it, so restore the requested position.
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
})();
