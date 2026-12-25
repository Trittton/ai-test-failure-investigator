// v1.1 rule baseline. Same contract as rules(bundle) in core/investigate.mjs.
// It adds a few general signals on top of the v1 rules and prefers "unknown"
// and separate groups when the evidence is weak. Limitations: challenge/RULES.md.
import { rules, validateBundle, validateResponse } from '../core/investigate.mjs';

// Transport failures only. ERR_ABORTED and ERR_BLOCKED_BY_CLIENT are left out on
// purpose: navigation or request interception by the test itself can cause them.
const CONNECTIVITY = [
  ['connection-refused', /ECONNREFUSED|ERR_CONNECTION_REFUSED|connection refused/i],
  ['connection-lost', /ECONNRESET|ERR_CONNECTION_(?:RESET|CLOSED)|ERR_EMPTY_RESPONSE|socket hang up/i],
  ['dns', /ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED/i],
  ['timeout', /ETIMEDOUT|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/i],
  ['unreachable', /ENETUNREACH|EHOSTUNREACH|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED/i],
  ['tls', /ERR_CERT_|CERT_HAS_EXPIRED|self[- ]signed certificate/i],
];

const REQUEST = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+?)\s*(?:->|=>|\s)\s*([1-5]\d\d\b|net::ERR_[A-Z_]+)(.*)$/;
const DEPENDENCY = /upstream|database|connection pool|ECONN|service unavailable|timed? ?out/i;
const SCRIPT_ERROR = /\b(?:TypeError|ReferenceError|RangeError|SyntaxError)\b|Uncaught|Unhandled (?:promise )?rejection/i;
const MISSING_ELEMENT = /waiting for (?:locator|selector|getBy)|element(?:\(s\))? not found|no element matches|unable to (?:find|locate) (?:an? )?element/i;
const REJECTION = /error|invalid|incorrect|required|missing|denied|wrong|fail|unauthori[sz]ed|forbidden|expired/i;

// "<selector>: expected <value>, received <value> after <n>ms"
const MISMATCH = /^(.+?): expected (.+?), received (.*?)(?: after \d+ ?ms)?$/;

function endpointOf(url) {
  return url
    .replace(/^https?:\/\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27})(?=\/|$)/gi, '/:id');
}

function requestsOf(item) {
  return item.network.flatMap((line) => {
    const match = line.match(REQUEST);
    if (!match) return [];
    const [, method, url, outcome, body] = match;
    return [{
      method,
      endpoint: `${method} ${endpointOf(url)}`,
      status: /^\d/.test(outcome) ? Number(outcome) : null,
      body: body.trim(),
      line: line.trim(),
    }];
  });
}

const finding = (cause, key, evidence, hypothesis, nextCheck) => ({
  cause, key: JSON.stringify([cause, ...key]), evidence, hypothesis, nextCheck,
});

function connectivityFailure(item, requests) {
  // Network lines come first because they name the endpoint.
  const sources = [
    ...item.network.map((line) => ['network', line]),
    ...item.error.split('\n').map((line) => ['error', line]),
    ...item.console.map((line) => ['console', line]),
  ];
  for (const [field, line] of sources) {
    const kind = CONNECTIVITY.find(([, pattern]) => pattern.test(line))?.[0];
    if (!kind) continue;
    const request = requests.find((r) => r.line === line.trim());
    const url = line.match(/https?:\/\/[^\s'")]+/i)?.[0];
    // Without a known target, the item stays in a group of its own.
    const target = request?.endpoint ?? (url ? endpointOf(url) : item.id);
    return finding('infrastructure', ['network', kind, target], [`${field}: ${line.trim()}`],
      `A network failure (${kind}) prevented a request from completing.`,
      'Check DNS, connectivity and the health of the target service at the time of the failure.');
  }
  return null;
}

function serviceFailure(requests) {
  const hit = requests.find((r) => r.status >= 502 && r.status <= 504)
    ?? requests.find((r) => r.status >= 500 && DEPENDENCY.test(r.body));
  if (!hit) return null;
  return finding('infrastructure', ['service', hit.endpoint, hit.status], [`network: ${hit.line}`],
    `A gateway, availability or dependency error (${hit.status}) was returned for ${hit.endpoint}.`,
    'Check the health and logs of the service, its proxy and its dependencies for this request.');
}

// Clicks and fills in the order the test performed them.
function actionsOf(item) {
  const fromCode = item.code.split('\n').flatMap((line) => {
    const match = line.match(/\.(click|fill)\(\s*(['"`])(.*?)\2/);
    return match ? [{ verb: match[1], selector: match[3] }] : [];
  });
  if (fromCode.length > 1) return fromCode;
  return item.steps.flatMap((step) => {
    const match = step.match(/^(click|fill) (.+)$/);
    return match ? [{ verb: match[1], selector: match[2] }] : [];
  });
}

// The server rejected a write as incomplete, and the test filled the named field
// only after clicking, with no second click.
function actionOrderDefect(item, requests) {
  const rejected = requests.find((r) => ['POST', 'PUT', 'PATCH'].includes(r.method)
    && (r.status === 400 || r.status === 422) && /required|missing|empty|blank/i.test(r.body));
  if (!rejected) return null;

  const actions = actionsOf(item);
  const lastClick = actions.findLastIndex((a) => a.verb === 'click');
  if (lastClick < 0) return null;
  const reason = rejected.body.toLowerCase();
  const late = actions.slice(lastClick + 1).find((a) => a.verb === 'fill'
    && a.selector.toLowerCase().split(/[^a-z]+/).some((word) => word.length > 2 && reason.includes(word)));
  if (!late) return null;

  const click = actions[lastClick].selector;
  return finding('test', ['order', rejected.endpoint, click, late.selector],
    [`network: ${rejected.line}`, `action order: click ${click} before fill ${late.selector}`],
    'The test submitted before entering a value that the server requires.',
    'Confirm the intended order of the test steps, including any shared helper.');
}

const unquote = (value) => value.match(/^(['"])(.*)\1$/)?.[2] ?? null;

function mismatchOf(item) {
  const match = item.error.split('\n')[0].match(MISMATCH);
  return match ? { selector: match[1], expected: match[2], received: match[3] } : null;
}

// The test hard-codes an identifier, while the server issued a different one.
function generatedIdentifierDefect(item, requests, mismatch) {
  if (!mismatch) return null;
  const expected = unquote(mismatch.expected);
  const received = unquote(mismatch.received);
  if (expected === null || received === null || !item.code.includes(expected)) return null;

  const identifier = /\b[A-Z]+-\d{2,}\b/g;
  const wanted = expected.match(identifier) ?? [];
  const got = received.match(identifier) ?? [];
  if (wanted.length !== 1 || got.length !== 1 || wanted[0] === got[0]) return null;
  if (expected.replace(wanted[0], '') !== received.replace(got[0], '')) return null;

  const issued = requests.find((r) => r.method === 'POST' && r.status >= 200 && r.status < 300
    && r.body.includes(`"${got[0]}"`));
  if (!issued) return null;
  return finding('test', ['identifier', item.id], [`error: ${item.error}`, `network: ${issued.line}`],
    'The test expects a fixed identifier, but the server issues a new one.',
    'Check whether the expected identifier should be read from the response.');
}

// Two phrases of equal length that differ in exactly one word.
function isWordingDrift(mismatch) {
  const expected = unquote(mismatch.expected)?.split(/\s+/);
  const received = unquote(mismatch.received)?.split(/\s+/);
  if (!expected || !received || expected.length < 3 || expected.length !== received.length) return false;
  if (/\d/.test(`${mismatch.expected}${mismatch.received}`)) return false;
  return expected.filter((word, i) => word !== received[i]).length === 1;
}

function ambiguity(item, requests, mismatch) {
  const intermittent = item.attempts.includes('pass');
  const scripted = [item.error, ...item.console].some((line) => SCRIPT_ERROR.test(line));
  if (scripted || requests.some((r) => r.status >= 500)) return null;

  if (intermittent && (mismatch || MISSING_ELEMENT.test(item.error))) {
    return 'The failure is intermittent and no failed request or script error explains it.';
  }
  if (!mismatch) return null;
  if (isWordingDrift(mismatch)) {
    return 'The wording differs by one word; either the expectation or the product text may be wrong.';
  }
  const rejected = requests.some((r) => r.status >= 400);
  if (rejected && !REJECTION.test(`${mismatch.selector} ${mismatch.expected}`)) {
    return 'A request was rejected in a flow that does not appear to expect it; test data or the product may be at fault.';
  }
  return null;
}

function fallback(item, base, mismatch) {
  // Group on unmodified values: blanking numbers would merge distinct failures.
  const error = item.error.replace(/ after \d+ ?ms$/, '').trim();
  const key = mismatch
    ? ['mismatch', mismatch.selector, mismatch.expected, mismatch.received]
    : ['other', error || item.id, item.network.map((line) => line.match(REQUEST)?.slice(1, 4))];
  if (base.cause === 'unknown') key.push(item.id);
  return finding(base.cause, key, base.evidence, base.hypothesis, base.nextCheck);
}

function diagnose(item) {
  const requests = requestsOf(item);
  const external = connectivityFailure(item, requests) ?? serviceFailure(requests);
  if (external) return external;

  const [base] = rules({ schema: 1, items: [item] }).groups;
  // Remaining environment signals (disk, memory, browser, port) come from v1.
  if (base.cause === 'infrastructure') return fallback(item, base, null);

  const mismatch = mismatchOf(item);
  const defect = actionOrderDefect(item, requests) ?? generatedIdentifierDefect(item, requests, mismatch);
  if (defect) return defect;

  const doubt = ambiguity(item, requests, mismatch);
  if (doubt) {
    return finding('unknown', ['ambiguous', item.id], base.evidence, doubt,
      'Compare the expected behaviour with the requirement and reproduce the steps manually.');
  }
  return fallback(item, base, mismatch);
}

export function improvedRules(bundle) {
  validateBundle(bundle);
  const groups = new Map();
  for (const item of bundle.items) {
    const { key, cause, hypothesis, evidence, nextCheck } = diagnose(item);
    const group = groups.get(key);
    if (group) {
      group.ids.push(item.id);
      group.evidence = [...new Set([...group.evidence, ...evidence])].slice(0, 4);
    } else {
      groups.set(key, { ids: [item.id], cause, hypothesis, evidence, nextCheck });
    }
  }
  return validateResponse(bundle, { groups: [...groups.values()] });
}
