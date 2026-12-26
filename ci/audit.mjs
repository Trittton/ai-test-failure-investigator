// Offline checks for the public GitHub Actions experiment. No network or file access.
//
// audit(inputs, links, records) confirms that the model inputs map one-to-one to
// incident records and do not reveal what is known about the outcome.
// Error messages are fixed text plus positions. They never repeat input values.
//
// The leak and privacy checks are heuristics and do not replace human review.

const arrays = ['diagnostic', 'context', 'environment'];
const inputKeys = ['id', 'step', ...arrays];
const linkKeys = ['id', 'incident'];
const sides = ['failed', 'passed'];
const prose = ['summary', 'evidence', 'fix'];

const githubLink = /\b(?:github\.com|githubusercontent\.com)[/:][^\s]/i;

const secretPatterns = [
  /\bgh[pousr]_[A-Za-z0-9]{16,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  /\b(?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*\S{6,}/i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/
];

// Home directories of hosted runners are not personal.
const personalPatterns = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/,
  /[A-Za-z]:[\\/]+Users[\\/]+(?!runner(?:admin)?(?![\w.-]))[^\\/\s]+/i,
  /\/(?:Users|home)\/(?!runner(?:admin)?(?![\w.-]))[^/\s]+/
];

class AuditError extends Error {}

function check(condition, message) {
  if (!condition) throw new AuditError(message);
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasExactKeys = (value, keys) =>
  isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const isText = value => typeof value === 'string' && value.trim() !== '';
const isLines = value => Array.isArray(value) && Array.from(value).every(line => typeof line === 'string');

// Removes terminal color codes, which could otherwise split a leaked value.
const plain = value => value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
const fold = value => plain(value).replace(/\s+/g, ' ').trim().toLowerCase();

// Collects the values that no input may contain, from every record.
function knownValues(records) {
  const ids = new Set(), hashes = [], texts = [];
  for (const record of records) {
    for (const side of sides) {
      const {run, job, sha} = record[side];
      check([run, job].every(id => Number.isSafeInteger(id) && id > 0), 'records: invalid run or job id');
      check(typeof sha === 'string' && /^[0-9a-f]{40}$/i.test(sha), 'records: invalid commit hash');
      ids.add(String(run)).add(String(job));
      hashes.push(sha.toLowerCase());
    }
    for (const field of prose) {
      check(isText(record[field]), 'records: missing text field');
      texts.push(fold(record[field]));
    }
  }
  return {ids, hashes, texts};
}

function leak(value, {ids, hashes}) {
  const text = plain(value);
  if (githubLink.test(text)) return 'GitHub link';
  if (secretPatterns.some(pattern => pattern.test(text))) return 'possible secret';
  if (personalPatterns.some(pattern => pattern.test(text))) return 'possible personal data';
  if ((text.match(/\d+/g) ?? []).some(number => ids.has(number))) return 'known run or job id';
  // Abbreviated hashes of seven or more characters count too.
  const tokens = text.toLowerCase().match(/[0-9a-f]{7,}/g) ?? [];
  if (tokens.some(token => hashes.some(hash => hash.startsWith(token) || token.includes(hash)))) {
    return 'known commit hash';
  }
  return null;
}

function validate(inputs, links, records) {
  for (const list of [inputs, links, records]) check(Array.isArray(list), 'expected three arrays');
  check(records.length > 0, 'records: empty');
  check(inputs.length === records.length && links.length === records.length, 'coverage is not one-to-one');

  const byId = new Map();
  for (const record of records) {
    check(isObject(record) && isText(record.id) && sides.every(side => isObject(record[side])), 'records: invalid record');
    check(isText(record.failed.step), 'records: missing failed step');
    check(!byId.has(record.id), 'records: duplicate id');
    byId.set(record.id, record);
  }
  const known = knownValues(records);

  const linked = new Map(), used = new Set();
  links.forEach((link, index) => {
    const where = `links[${index}]`;
    check(hasExactKeys(link, linkKeys), `${where}: unexpected shape`);
    check(typeof link.id === 'string' && !linked.has(link.id), `${where}: invalid or duplicate id`);
    check(byId.has(link.incident) && !used.has(link.incident), `${where}: unknown or duplicate incident`);
    linked.set(link.id, byId.get(link.incident));
    used.add(link.incident);
  });

  const seen = new Set();
  inputs.forEach((input, index) => {
    const where = `inputs[${index}]`;
    check(hasExactKeys(input, inputKeys), `${where}: unexpected shape`);
    check(typeof input.id === 'string' && /^[0-9a-f]{10}$/.test(input.id), `${where}: invalid id`);
    check(!seen.has(input.id), `${where}: duplicate id`);
    seen.add(input.id);
    check(isText(input.step), `${where}: invalid step`);
    check(arrays.every(name => isLines(input[name])), `${where}: expected arrays of strings`);
    check(input.diagnostic.length > 0, `${where}: empty diagnostic`);
    check(linked.has(input.id), `${where}: no link`);
    check(input.step === linked.get(input.id).failed.step, `${where}: step does not match the failed step`);

    for (const value of [input.id, input.step, ...arrays.flatMap(name => input[name])]) {
      const reason = leak(value, known);
      check(!reason, `${where}: ${reason}`);
    }
    // Joining the lines also catches an explanation wrapped over several of them.
    const blocks = [fold(input.step), ...arrays.map(name => fold(input[name].join('\n')))];
    check(!blocks.some(block => known.texts.some(text => block.includes(text))), `${where}: known summary, explanation or fix`);
  });
}

export function audit(inputs, links, records) {
  try {
    validate(inputs, links, records);
  } catch (error) {
    // Unexpected errors may quote data, so they are replaced.
    throw error instanceof AuditError ? error : new AuditError('audit failed on malformed data');
  }
  return true;
}

// True if the first group quotes at least one whole log line that the model saw.
// In agent mode, only arrays returned by a recorded tool call are visible.
export function cited(input, run, mode) {
  const evidence = run?.response?.groups?.[0]?.evidence;
  if (!Array.isArray(evidence)) return false;

  let visible = [];
  if (mode === 'direct') {
    visible = arrays;
  } else if (mode === 'agent' && Array.isArray(run.steps)) {
    visible = arrays.filter(name => run.steps.some(step =>
      step?.id === input.id && step.tool === name && sameLines(step.result, input[name])));
  }

  const lines = new Set(visible.flatMap(name => input[name]).flatMap(entry => entry.split(/\r?\n/)).map(line => line.trim()));
  lines.delete('');
  return evidence.some(entry => typeof entry === 'string' && lines.has(entry.trim()));
}

function sameLines(result, expected) {
  return Array.isArray(result) && result.length === expected.length && expected.every((line, i) => result[i] === line);
}
