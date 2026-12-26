// Validates historical, sanitized GitHub Actions incident pairs: one failed job
// and a later successful job. Offline by default; nothing runs on import.
//
//   node incidents/check.mjs [records.json]            offline validation
//   node incidents/check.mjs [records.json] --online   also compare with GitHub
//
// Online mode uses the unauthenticated GitHub REST API (two requests per record,
// subject to GitHub's low anonymous rate limit). It never reads or sends a token.
import {readFileSync, realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const causes = Object.freeze(['test', 'infrastructure', 'product', 'unknown']);
const sides = ['failed', 'passed'];
const recordKeys = ['id', 'repo', 'workflow', 'job', 'failed', 'passed', 'cause', 'summary', 'evidence', 'fix', 'source'];
const sideKeys = ['run', 'job', 'sha', 'step', 'at'];

// Maximum length of each free-text field. The limits keep pasted logs out.
const nameLimit = 200;
const proseLimits = {summary: 500, evidence: 1000, fix: 500};

// Heuristics only: they catch common mistakes and do not replace human review.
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
const personalPatterns = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, // email address
  /(?:^|[\s(,;:])@[A-Za-z0-9][A-Za-z0-9-]*(?![A-Za-z0-9/_-])/, // @mention, not @scope/package
  /[A-Za-z]:\\Users\\[^\\\s]+/i, // Windows home directory
  /\/(?:Users|home)\/(?!runner(?:admin)?\b)[^/\s]+/ // personal home directory
];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => Number.isSafeInteger(value) && value > 0;

function isRepo(value) {
  if (typeof value !== 'string') return false;
  const match = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/.exec(value);
  return Boolean(match) && match[1] !== '.' && match[1] !== '..';
}

// Returns epoch milliseconds, or NaN unless the value is a real ISO date-time with a zone.
function parseTime(value) {
  if (typeof value !== 'string') return NaN;
  const match = /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return NaN;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return NaN;
  return Date.parse(value);
}

function isSource(value, repo) {
  if (typeof value !== 'string' || !isRepo(repo)) return false;
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:commit\/[0-9a-f]{7,40}|pull\/[1-9]\d*)$/.exec(value);
  return Boolean(match) && match[1].toLowerCase() === repo.toLowerCase();
}

function checkKeys(object, allowed, path, errors) {
  for (const key of allowed) {
    if (!Object.hasOwn(object, key)) errors.push(`${path}${key}: missing`);
  }
  // Unknown keys are not echoed because the key itself could contain unsafe text.
  if (Object.keys(object).some(key => !allowed.includes(key))) {
    errors.push(`${path.slice(0, -1) || 'record'}: unexpected field`);
  }
}

// Messages name the field and never repeat its value.
function checkText(value, path, limit, errors, prose = false) {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${path}: must be a non-empty string`);
    return;
  }
  if (value.length > limit) errors.push(`${path}: longer than ${limit} characters`);
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) {
    errors.push(`${path}: must be a single line without control characters`);
  }
  if (secretPatterns.some(pattern => pattern.test(value))) errors.push(`${path}: looks like it contains a secret`);
  if (prose && personalPatterns.some(pattern => pattern.test(value))) {
    errors.push(`${path}: looks like it contains personal information`);
  }
}

// Returns a list of problems; an empty list means the record is valid.
export function validateRecord(record) {
  if (!isObject(record)) return ['record: must be an object'];
  const errors = [];
  checkKeys(record, recordKeys, '', errors);
  if (typeof record.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(record.id)) {
    errors.push('id: must be 1-80 letters, digits, dots, dashes or underscores');
  } else if (secretPatterns.some(pattern => pattern.test(record.id))) {
    errors.push('id: looks like it contains a secret');
  }
  if (!isRepo(record.repo)) errors.push('repo: must be owner/name');
  checkText(record.workflow, 'workflow', nameLimit, errors);
  checkText(record.job, 'job', nameLimit, errors);
  for (const side of sides) {
    const value = record[side];
    if (!isObject(value)) {
      errors.push(`${side}: must be an object`);
      continue;
    }
    // A CI matrix fix can also change the rendered job name on the passing run.
    const renamed = side === 'passed' && Object.hasOwn(value, 'jobName');
    checkKeys(value, renamed ? [...sideKeys, 'jobName'] : sideKeys, `${side}.`, errors);
    if (renamed) checkText(value.jobName, 'passed.jobName', nameLimit, errors);
    if (!isId(value.run)) errors.push(`${side}.run: must be a positive integer`);
    if (!isId(value.job)) errors.push(`${side}.job: must be a positive integer`);
    if (typeof value.sha !== 'string' || !/^[0-9a-f]{40}$/.test(value.sha)) {
      errors.push(`${side}.sha: must be 40 lowercase hex characters`);
    }
    checkText(value.step, `${side}.step`, nameLimit, errors);
    if (Number.isNaN(parseTime(value.at))) errors.push(`${side}.at: must be an ISO date-time with a time zone`);
  }
  // Both sides may share a run (re-run of a job) and a commit (flaky failure).
  if (isId(record.failed?.job) && record.failed.job === record.passed?.job) {
    errors.push('passed.job: must differ from failed.job');
  }
  if (parseTime(record.passed?.at) <= parseTime(record.failed?.at)) {
    errors.push('passed.at: must be later than failed.at');
  }
  if (!causes.includes(record.cause)) errors.push(`cause: must be one of ${causes.join(', ')}`);
  for (const [key, limit] of Object.entries(proseLimits)) checkText(record[key], key, limit, errors, true);
  if (!isSource(record.source, record.repo)) {
    errors.push('source: must be an https://github.com commit or pull request link on the same repo');
  }
  return errors;
}

// Validates the whole file, including uniqueness of record IDs and job IDs.
export function validateRecords(records) {
  if (!Array.isArray(records) || records.length === 0) return ['records: must be a non-empty array'];
  const errors = [];
  const ids = new Set();
  const jobs = new Set();
  records.forEach((record, index) => {
    const prefix = `records[${index}]`;
    errors.push(...validateRecord(record).map(error => `${prefix}.${error}`));
    if (typeof record?.id === 'string') {
      const id = record.id.toLowerCase();
      if (ids.has(id)) errors.push(`${prefix}.id: duplicate record id`);
      ids.add(id);
    }
    // A set per record: reuse inside one record is already reported above.
    const own = new Set(sides.map(side => record?.[side]?.job).filter(isId));
    for (const job of own) {
      if (jobs.has(job)) errors.push(`${prefix}: job id ${job} is already used by another record`);
      jobs.add(job);
    }
  });
  return errors;
}

// Public web links for a record that has already passed validation.
export function links(record) {
  const base = `https://github.com/${record.repo}`;
  const side = ({run, job, sha}) => ({
    run: `${base}/actions/runs/${run}`,
    job: `${base}/actions/runs/${run}/job/${job}`,
    commit: `${base}/commit/${sha}`
  });
  return {failed: side(record.failed), passed: side(record.passed), source: record.source};
}

export function jobApiUrl(record, side) {
  return `https://api.github.com/repos/${record.repo}/actions/jobs/${record[side].job}`;
}

// Compares one side of a record with the job object returned by the REST API.
export function compareJob(record, side, job) {
  const path = `${record.id}.${side}`;
  if (!isObject(job)) return [`${path}: API response is not a job object`];
  const expected = record[side];
  const conclusion = side === 'failed' ? 'failure' : 'success';
  const errors = [];
  const same = (field, actual, wanted) => {
    if (actual !== wanted) errors.push(`${path}: ${field} does not match`);
  };
  same('id', job.id, expected.job);
  same('run_id', job.run_id, expected.run);
  same('head_sha', job.head_sha, expected.sha);
  same('name', job.name, expected.jobName ?? record.job);
  same('workflow_name', job.workflow_name, record.workflow);
  same('conclusion', job.conclusion, conclusion);
  same('started_at', parseTime(job.started_at), parseTime(expected.at));
  // Step names can repeat: a failure needs one failed match, a pass needs all to succeed.
  const steps = Array.isArray(job.steps) ? job.steps.filter(step => step?.name === expected.step) : [];
  const matches = step => step.conclusion === conclusion;
  if (steps.length === 0) errors.push(`${path}: step not found`);
  else if (!(side === 'failed' ? steps.some(matches) : steps.every(matches))) {
    errors.push(`${path}: step conclusion is not ${conclusion}`);
  }
  return errors;
}

// Validates offline first, so no request is built from an invalid record.
export async function verifyOnline(records, {fetch: request = globalThis.fetch} = {}) {
  const invalid = validateRecords(records);
  if (invalid.length) return invalid;
  const errors = [];
  for (const record of records) {
    for (const side of sides) {
      const path = `${record.id}.${side}`;
      try {
        const response = await request(jobApiUrl(record, side), {
          headers: {
            accept: 'application/vnd.github+json',
            'user-agent': 'incident-check',
            'x-github-api-version': '2022-11-28'
          },
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        });
        const limited = response.status === 429 ||
          (response.status === 403 && response.headers?.get('x-ratelimit-remaining') === '0');
        if (limited) {
          errors.push(`${path}: GitHub rate limit reached; verification is incomplete`);
          return errors;
        }
        if (!response.ok) errors.push(`${path}: GitHub API returned HTTP ${response.status}`);
        else errors.push(...compareJob(record, side, await response.json()));
      } catch {
        errors.push(`${path}: GitHub API request failed`);
      }
    }
  }
  return errors;
}

export function loadRecords(file = new URL('./records.json', import.meta.url)) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Returns the exit code: 0 valid, 1 invalid or mismatched, 2 wrong usage.
export async function main(argv, {log = console.log, error = console.error, fetch} = {}) {
  const flags = argv.filter(arg => arg.startsWith('-'));
  const files = argv.filter(arg => !arg.startsWith('-'));
  if (flags.some(flag => flag !== '--online') || files.length > 1) {
    error('Usage: node incidents/check.mjs [records.json] [--online]');
    return 2;
  }
  let records;
  try {
    records = loadRecords(files[0]);
  } catch (problem) {
    // Parser messages quote file contents, so they are not printed.
    error(problem instanceof SyntaxError ? 'Records file is not valid JSON.' : 'Cannot read the records file.');
    return 1;
  }
  const online = flags.includes('--online');
  const errors = online ? await verifyOnline(records, {fetch}) : validateRecords(records);
  if (errors.length) {
    for (const line of errors) error(line);
    return 1;
  }
  log(`${records.length} incident pair(s) passed ${online ? 'offline and online' : 'offline'} checks.`);
  return 0;
}

function isEntryPoint() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) process.exitCode = await main(process.argv.slice(2));
