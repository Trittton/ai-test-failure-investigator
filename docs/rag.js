// Static replay of recorded answers with and without retrieved history. Reads window.RAG from rag-data.js.
(() => {
  'use strict';

  const CAUSES = {
    product: 'Problem in the code',
    test: 'Problem in the test',
    infrastructure: 'Problem in the CI setup',
    unknown: 'Unknown'
  };
  const MODES = [
    { key: 'plain', name: 'Without history' },
    { key: 'rag', name: 'With history' }
  ];
  const VERDICTS = {
    correct: '✓ Matches the reference',
    wrong: '✗ Differs from the reference',
    unknown: '? Answered “unknown”',
    missing: 'No recorded answer'
  };
  const PREVIEW_LINES = 8;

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
  const text = (value) => (value === undefined || value === null ? '' : String(value));
  const causeOf = (value) => (Object.hasOwn(CAUSES, value) ? value : 'unknown');
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const duration = (ms) => (!Number.isFinite(ms) ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

  // Only https links are rendered; anything else in the data is dropped.
  function link(href, label, key) {
    let url;
    try { url = new URL(text(href)); } catch { return null; }
    if (url.protocol !== 'https:') return null;
    return el('a', { href: url.href, rel: 'noopener noreferrer', 'data-key': key }, `${label} ↗`);
  }

  const stamp = (value) => (value ? Date.parse(value) : NaN);
  function day(value) {
    const at = stamp(value);
    if (!Number.isFinite(at)) return el('span', {}, text(value) || 'date not recorded');
    const date = new Date(at);
    return el('time', { datetime: date.toISOString().slice(0, 10) },
      date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  }
  // How long before the new failure the old one was resolved. Says nothing when the dates do not support it.
  function before(resolvedAt, failedAt) {
    const gap = stamp(failedAt) - stamp(resolvedAt);
    if (!Number.isFinite(gap) || gap < 0) return '';
    const days = Math.floor(gap / 864e5);
    return days < 1 ? 'less than a day earlier' : `${count(days, 'day')} earlier`;
  }

  const title = (entry) => `${text(entry.repo)}: ${text(entry.summary)}`;
  const matches = (entry) => list(entry.history);

  function answerOf(entry, model, mode) {
    const found = entry.answers?.[model]?.[mode];
    return found && typeof found === 'object' ? found : null;
  }
  // Strict: the category must equal the reference label. A missing answer is never correct.
  function correct(entry, model, mode) {
    const found = answerOf(entry, model, mode);
    return Boolean(found) && Object.hasOwn(CAUSES, found.cause) && found.cause === entry.cause;
  }
  function verdictOf(entry, model, mode) {
    const found = answerOf(entry, model, mode);
    if (!found) return 'missing';
    if (correct(entry, model, mode)) return 'correct';
    return causeOf(found.cause) === 'unknown' ? 'unknown' : 'wrong';
  }
  const flipped = (entry, model) => correct(entry, model, 'plain') !== correct(entry, model, 'rag');

  // Words the search matched on are highlighted wherever they appear as whole tokens.
  function marked(line, terms) {
    if (!terms.size) return [text(line)];
    return text(line).split(/([A-Za-z0-9_]+)/).filter(Boolean)
      .map((part) => (terms.has(part.toLowerCase()) ? el('mark', {}, part) : part));
  }
  const block = (lines, terms, key) => el('pre', { tabindex: '0', 'data-key': key },
    lines.map((line, i) => [i > 0 && '\n', marked(line, terms)]));

  // A short preview first; the rest of the lines open on request.
  function log(lines, terms, key) {
    const all = list(lines).map(text);
    if (!all.length) return [el('p', { class: 'hint', 'data-key': key }, 'No error lines were recorded.')];
    const rest = all.slice(PREVIEW_LINES);
    return [
      block(all.slice(0, PREVIEW_LINES), terms, key),
      rest.length > 0 && el('details', { 'data-key': `${key}-more` },
        el('summary', {}, `Show ${count(rest.length, 'more line')}`),
        block(rest, terms, `${key}-rest`))
    ];
  }

  const termSet = (values) => new Set(list(values).map((t) => text(t).toLowerCase()).filter(Boolean));

  /* ---------- totals ---------- */

  function renderScores(models, cases) {
    const subset = cases.filter(c => matches(c).length);
    const sample = el('p', { class: 'sample', 'data-key': 'sample' },
      cases.length + ' public failures. ', el('b', {}, subset.length + ' had a keyword match. '),
      'The other ' + (cases.length - subset.length) + ' use the original answer in both columns.');

    const cards = models.map((model) => {
      const right = mode => c => correct(c, model.key, mode);
      const sum = {
        fixed: subset.filter(c => !right('plain')(c) && right('rag')(c)).length,
        broken: subset.filter(c => right('plain')(c) && !right('rag')(c)).length,
      };
      const figure = mode => el('div', {},
        el('dt', {}, mode.name),
        el('dd', { class: 'figure', 'data-key': 'score-' + model.key + '-' + mode.key + '-correct' },
          String(cases.filter(right(mode.key)).length), el('small', {}, ' of ' + cases.length + ' correct')),
        el('dd', { class: 'time' }, subset.filter(right(mode.key)).length + '/' + subset.length + ' on matched cases'));
      return el('section', { class: 'scorecard', 'data-key': 'score-' + model.key, 'data-model': model.key },
        el('h3', {}, model.name),
        el('dl', { class: 'pair' }, ...MODES.map(figure)),
        el('p', {class:'fine','data-key':'repeat-' + model.key}, 'Repeat without history on matched cases — '
          + subset.filter(right('repeat')).length + '/' + subset.length),
        el('ul', { class: 'switches', 'aria-label': 'Verdicts that changed with history' },
          el('li', { class: 'up', 'data-key': `score-${model.key}-fixed`, 'data-count': String(sum.fixed) },
            el('b', {}, String(sum.fixed)), 'wrong → right'),
          el('li', { class: 'down', 'data-key': `score-${model.key}-broken`, 'data-count': String(sum.broken) },
            el('b', {}, String(sum.broken)), 'right → wrong')));
    });
    $('#scores').replaceChildren(sample, el('div', { class: 'scoregrid' }, cards));
  }

  /* ---------- one case ---------- */

  function renderHistory(entry) {
    const found = matches(entry);
    const node = $('#history');
    node.setAttribute('data-matches', String(found.length));
    if (!found.length) {
      node.replaceChildren(el('div', { class: 'empty', 'data-key': 'no-history' },
        el('p', {}, el('b', {}, 'No earlier failure matched.')),
        el('p', {}, 'The search found nothing usable from another repository before this failure. The model got no extra context, so the with-history result below reuses the baseline answer.')));
      return;
    }
    node.replaceChildren(
      el('p', { class: 'found' }, `The model received the earlier error lines and fix for each match. Repository names, dates, scores and summaries are shown for inspection.`),
      el('div', { class: 'matches' }, found.map((match, i) => {
        const terms = termSet(match.terms);
        const gap = before(match.resolvedAt, entry.failedAt);
        const score = Number.isFinite(match.score) ? match.score.toFixed(1) : '—';
        return el('article', { class: 'match', 'data-key': `match-${i + 1}`, 'data-match': text(match.id) },
          el('p', { class: 'eyebrow' }, text(match.repo), ' · resolved ', day(match.resolvedAt), gap && ` · ${gap}`),
          el('strong', { 'data-key': 'match-summary' }, text(match.summary)),
          el('p', { class: 'time score-line','data-key': 'match-score', 'data-score': text(match.score) }, `BM25 score ${score} · higher means stronger keyword overlap`),
          terms.size > 0 && el('ul', { class: 'terms', 'data-key': 'match-terms' },
            el('li', {}, 'Matched on'), [...terms].map((term) => el('li', {}, term))),
          el('p', { class: 'fix', 'data-key': 'match-fix' }, el('b', {}, 'Change in the passing run — '), text(match.fix) || 'not recorded'),
          list(match.diagnostic).length > 0 && el('details', {},
            el('summary', {}, 'Its error lines'),
            log(match.diagnostic, terms, 'match-diagnostic')),
          el('p', {}, link(match.source, 'Source of the past fix', 'match-source') || 'No source link recorded.'));
      })));
  }

  function answerCard(entry, model, mode) {
    const found = answerOf(entry, model.key, mode.key);
    const key = `answer-${model.key}-${mode.key}`;
    const verdict = verdictOf(entry, model.key, mode.key);
    const verdictLine = el('p', { class: `verdict-line ${verdict}`, 'data-key': `verdict-${model.key}-${mode.key}`, 'data-verdict': verdict, hidden: true }, VERDICTS[verdict]);

    if (!found) {
      return el('section', { class: 'answer reused', 'data-key': key, 'data-missing': 'true' },
        el('div', {}, el('span', { class: 'mode' }, mode.name), el('strong', { class: 'big' }, 'No recorded answer')));
    }
    if (found.reused) {
      const cause = causeOf(found.cause);
      return el('section', { class: 'answer reused', 'data-key': key, 'data-reused': 'true', 'data-cause': cause },
        el('div', {},
          el('span', { class: 'mode' }, mode.name),
          el('strong', { class: 'big', 'data-key': `${key}-cause` }, `Baseline reused: ${CAUSES[cause]}`),
          verdictLine),
        el('p', { 'data-key': `${key}-reused-note` }, matches(entry).length
          ? 'The model was not called again for this case. The with-history result is the same answer as “Without history”.'
          : 'No earlier failure matched, so the model was not called again. The with-history result is the same answer as “Without history”.'),
        el('p', { class: 'time', 'data-key': `${key}-time`, 'data-ms': '0' }, 'No extra model time'));
    }

    const cause = causeOf(found.cause);
    const evidence = list(found.evidence).map(text).filter(Boolean);
    return el('section', { class: `answer ${cause}`, 'data-key': key, 'data-reused': 'false', 'data-cause': cause },
      el('div', {},
        el('span', { class: 'mode' }, mode.name),
        el('strong', { class: 'big', 'data-key': `${key}-cause` }, CAUSES[cause]),
        verdictLine),
      el('div', {}, el('h5', {}, 'Explanation'),
        el('p', { 'data-key': `${key}-hypothesis` }, text(found.hypothesis) || 'No explanation recorded.')),
      el('div', {}, el('h5', {}, 'Evidence it cited'),
        evidence.length
          ? el('ul', { 'data-key': `${key}-evidence` }, evidence.map((item) => el('li', {}, item)))
          : el('p', { 'data-key': `${key}-evidence` }, 'None cited.')),
      el('div', {}, el('h5', {}, 'Suggested next check'),
        el('p', { 'data-key': `${key}-next` }, text(found.nextCheck) || 'None suggested.')),
      el('p', { class: 'time', 'data-key': `${key}-time`, 'data-ms': String(found.ms) }, `Model time: ${duration(found.ms)}`));
  }

  // What changed between the two answers, without saying which one is right.
  function shift(entry, model) {
    const plain = answerOf(entry, model.key, 'plain');
    const rag = answerOf(entry, model.key, 'rag');
    if (!plain || !rag) return null;
    const [a, b] = [causeOf(plain.cause), causeOf(rag.cause)];
    const state = rag.reused ? 'reused' : a === b ? 'same' : 'changed';
    const label = { reused: 'Baseline reused', same: 'Same category both times', changed: `Category changed: ${CAUSES[a]} → ${CAUSES[b]}` }[state];
    return el('p', { class: `shift ${state}`, 'data-key': `shift-${model.key}`, 'data-shift': state }, label);
  }

  function renderComparison(models, entry) {
    $('#comparison').replaceChildren(...models.map((model) =>
      el('section', { class: 'model', 'data-key': `model-${model.key}`, 'data-model': model.key },
        el('div', { class: 'model-head' },
          el('h4', { 'data-key': `model-${model.key}-name` }, model.name),
          shift(entry, model)),
        el('div', { class: 'duo' }, MODES.map((mode) => answerCard(entry, model, mode))),
        answerOf(entry, model.key, 'repeat') && el('details', {},
          el('summary', {}, 'Repeat with the same log and no history'),
          answerCard(entry, model, {key:'repeat', name:'Second baseline call'})))));
  }

  function renderReference(entry) {
    const cause = causeOf(entry.cause);
    const node = $('#reference');
    node.className = `reference ${cause}`;
    node.setAttribute('data-cause', cause);
    node.setAttribute('aria-label', 'Reference cause and fix');
    const links = [link(entry.jobUrl, 'Failed job', 'job-link'), link(entry.source, 'Source of the fix', 'fix-link')].filter(Boolean);
    node.replaceChildren(
      el('h4', {}, 'Reference cause'),
      el('strong', { class: 'big', 'data-key': 'reference-cause' }, CAUSES[cause]),
      el('p', { 'data-key': 'reference-fix' }, el('b', {}, 'Fix: '), text(entry.fix) || 'not recorded'),
      links.length > 0 && el('ul', { class: 'links' }, links.map((a) => el('li', {}, a))));
  }

  function setRevealed(on) {
    $('#reference').hidden = !on;
    $('#reveal').hidden = on;
    $('#reveal').setAttribute('aria-expanded', String(on));
    $('#case').setAttribute('data-revealed', String(on));
    for (const line of document.querySelectorAll('#comparison .verdict-line')) line.hidden = !on;
  }

  function renderCase(models, entry) {
    const found = matches(entry);
    const terms = termSet(found.flatMap((match) => list(match.terms)));
    const node = $('#case');
    node.setAttribute('data-case', text(entry.id));
    node.setAttribute('data-history', String(found.length));
    $('#case-meta').replaceChildren(text(entry.repo), ' · failed ', day(entry.failedAt));
    $('#case-title').textContent = text(entry.summary);
    $('#failed-step').textContent = text(entry.step) || 'not recorded';
    $('#diagnostic').replaceChildren(...log(entry.diagnostic, terms, 'log-preview').filter(Boolean),
      ...(terms.size ? [el('p', { class: 'hint' }, el('mark', {}, 'Highlighted'), ' words are the ones the keyword search matched on.')] : []));
    const details = el('details', {}, el('summary', {}, 'See surrounding log lines and environment'),
      el('h5', {}, 'Context'), block(entry.context, terms, 'context'),
      el('h5', {}, 'Environment'), block(entry.environment, new Set(), 'environment'));
    $('#diagnostic').append(details);
    renderHistory(entry);
    renderComparison(models, entry);
    renderReference(entry);
    setRevealed(false);
  }

  /* ---------- start ---------- */

  // First case with a past match, preferring one where history changed a verdict.
  function firstCase(models, cases) {
    const withHistory = (c) => matches(c).length > 0;
    const changed = cases.findIndex((c) => withHistory(c) && models.some((m) => flipped(c, m.key)));
    if (changed >= 0) return changed;
    return Math.max(cases.findIndex(withHistory), 0);
  }

  function start() {
    const data = window.RAG;
    const models = list(data?.models).filter((m) => m && m.key).map((m) => ({ key: text(m.key), name: text(m.name) || text(m.key) }));
    const cases = list(data?.cases).filter((c) => c && c.id);
    if (!models.length || !cases.length) throw new Error('No recorded cases');

    const select = $('#case-select');
    select.replaceChildren(...cases.map((c) => {
      const n = matches(c).length;
      return el('option', { value: text(c.id) }, `${title(c)} · ${n ? count(n, 'past match', 'past matches') : 'no past match'}`);
    }));

    const fromHash = () => {
      let id = location.hash.slice(1);
      try { id = decodeURIComponent(id); } catch { /* keep the raw hash */ }
      return cases.findIndex((c) => text(c.id) === id);
    };

    let index = -1;
    const show = (next, user = true) => {
      index = Math.min(Math.max(next, 0), cases.length - 1);
      const entry = cases[index];
      select.value = text(entry.id);
      $('#position').textContent = `${index + 1} of ${cases.length}`;
      $('#prev').disabled = index === 0;
      $('#next').disabled = index === cases.length - 1;
      renderCase(models, entry);
      if (!user) return;
      try { history.replaceState(null, '', `#${encodeURIComponent(text(entry.id))}`); } catch { /* file: pages may refuse */ }
      $('#announce').textContent = `Showing case ${index + 1} of ${cases.length}: ${title(entry)}`;
    };

    select.addEventListener('change', () => show(cases.findIndex((c) => text(c.id) === select.value)));
    $('#prev').addEventListener('click', () => show(index - 1));
    $('#next').addEventListener('click', () => show(index + 1));
    $('#reveal').addEventListener('click', () => {
      setRevealed(true);
      $('#reference').focus({ preventScroll: true });
      $('#announce').textContent = `Reference cause: ${CAUSES[causeOf(cases[index].cause)]}`;
    });
    window.addEventListener('hashchange', () => {
      const linked = fromHash();
      if (linked >= 0 && linked !== index) show(linked, false);
    });

    renderScores(models, cases);
    const linked = fromHash();
    show(linked >= 0 ? linked : firstCase(models, cases), false);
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
