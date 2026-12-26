// Lexical retrieval of earlier, already resolved CI failures for one new failure.
// Plain BM25 over the recorded failure text (step, diagnostic, context). Nothing here loads files or calls a model.
// retrieve() never touches a record's fix, outcome, labels or environment; only contextFor() reads the fix.

const K1 = 1.2;
const B = 0.75;
const MAX_HITS = 2;
const MIN_OVERLAP = 2; // distinct shared terms, at least one of them in both diagnostics
const MAX_TERMS = 8;
const MAX_LINES = 2;
const MAX_LINE = 200;
const MAX_FIX = 300;

// Words that appear in almost any CI log and say nothing about the fault.
const STOP = new Set(('the and for with not from that this are was has have but can while when into see should does '
  + 'error errors err failed fail failure failures run running exit code status process completed command '
  + 'test tests npm npx pnpm node warning warnings found file files line expected actual problem group').split(' '));

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
// Date.parse silently normalizes e.g. February 30 into March.
export function time(value) {
  if (typeof value !== 'string' || !ISO.test(value)) return NaN;
  const date = value.slice(0,10);
  const midnight = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10) !== date) return NaN;
  return Date.parse(value);
}
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const repoKey = (value) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '') : '');
const lines = (value) => (Array.isArray(value) ? value.filter((line) => typeof line === 'string') : []);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const round = (value) => Math.round(value * 1000) / 1000;

// A term is 3+ letters or digits with at least one letter, so bare line numbers and durations are dropped.
const tokens = (texts) => texts.join('\n').toLowerCase().split(/[^a-z0-9]+/)
  .filter((term) => term.length >= 3 && /[a-z]/.test(term) && !STOP.has(term));

// Two diagnostics are the same evidence when they differ only in case, spacing or numbers.
const diagnosticKey = (input) => lines(input.diagnostic).join(' ').toLowerCase()
  .replace(/\d+/g, '0').replace(/\s+/g, ' ').trim();

const failureText = (input) => [typeof input.step === 'string' ? input.step : '', ...lines(input.diagnostic), ...lines(input.context)];

export function retrieve(query, history) {
  const failedAt = time(query?.failedAt);
  const repo = repoKey(query?.repo);
  if (Number.isNaN(failedAt)) throw new TypeError('query.failedAt: expected an ISO timestamp with a time zone');
  if (!repo) throw new TypeError('query.repo: expected non-empty text');
  if (!isObject(query.input)) throw new TypeError('query.input: expected a CI input');
  if (!Array.isArray(history)) throw new TypeError('history: expected an array');

  // Gate first. A record that cannot be proven earlier and from another repo is dropped,
  // so nothing resolved at or after the failure reaches the index or the document frequencies.
  const eligible = [];
  for (const record of history) {
    if (!isObject(record) || !isObject(record.input)) continue;
    const at = time(record.resolvedAt);
    const other = repoKey(record.repo);
    const { id } = record.input;
    if (!(at < failedAt) || !other || other === repo) continue;
    if (typeof id !== 'string' || !id || id === query.input.id) continue;
    eligible.push({ id, at, key: diagnosticKey(record.input), input: record.input });
  }
  eligible.sort((a, b) => a.at - b.at || compare(a.id, b.id) || compare(a.key, b.key));

  // Duplicate evidence: the query's own diagnostic is never a hit, and a repeated one is indexed once (earliest).
  const seenKeys = new Set(['', diagnosticKey(query.input)]);
  const seenIds = new Set();
  const docs = [];
  const df = new Map();
  let total = 0;
  for (const { id, key, input } of eligible) {
    if (seenKeys.has(key) || seenIds.has(id)) continue;
    seenKeys.add(key);
    seenIds.add(id);
    const terms = tokens(failureText(input));
    const tf = new Map();
    for (const term of terms) tf.set(term, (tf.get(term) ?? 0) + 1);
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    total += terms.length;
    docs.push({ id, tf, length: terms.length, diagnostic: new Set(tokens(lines(input.diagnostic))) });
  }

  const queryTerms = [...new Set(tokens(failureText(query.input)))].sort();
  const queryDiagnostic = new Set(tokens(lines(query.input.diagnostic)));
  const average = total / docs.length;
  const hits = [];
  for (const doc of docs) {
    const shared = [];
    for (const term of queryTerms) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      const idf = Math.log(1 + (docs.length - df.get(term) + 0.5) / (df.get(term) + 0.5));
      shared.push({ term, weight: idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * doc.length / average)) });
    }
    if (shared.length < MIN_OVERLAP) continue;
    if (!shared.some(({ term }) => queryDiagnostic.has(term) && doc.diagnostic.has(term))) continue;
    const score = round(shared.reduce((sum, { weight }) => sum + weight, 0));
    shared.sort((a, b) => b.weight - a.weight || compare(a.term, b.term));
    hits.push({ id: doc.id, score, terms: shared.slice(0, MAX_TERMS).map(({ term }) => term) });
  }
  return hits.sort((a, b) => b.score - a.score || compare(a.id, b.id)).slice(0, MAX_HITS);
}

const clip = (text, max) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

// Bounded text of the retrieved records, in hit order. Pass only hits returned by retrieve():
// this function has no query, so it cannot repeat the temporal gate. An id that occurs more
// than once in history is skipped, because the wrong copy could be a later one.
export function contextFor(hits, history) {
  const byId = new Map();
  for (const record of history) {
    const id = record?.input?.id;
    if (typeof id === 'string') byId.set(id, byId.has(id) ? null : record);
  }
  const out = [];
  for (const hit of hits.slice(0, MAX_HITS)) {
    const record = byId.get(hit?.id);
    if (!record) continue;
    out.push({
      id: hit.id,
      diagnostic: lines(record.input.diagnostic).filter((line) => line.trim()).slice(0, MAX_LINES).map((line) => clip(line, MAX_LINE)),
      fix: clip(typeof record.fix === 'string' ? record.fix : '', MAX_FIX),
    });
  }
  return out;
}
