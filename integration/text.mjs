// Text hygiene shared by the Playwright adapter and the report renderer.
// Everything that comes from a test report or a model is untrusted and passes through here.

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
// Keeps tab and newline, drops every other control character.
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;
// Zero-width, bidi and line-separator characters, built from code points so this file stays plain ASCII.
const INVISIBLE = new RegExp(`[${[[0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff]]
  .map(([from, to]) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`).join('')}]`, 'g');

const MASK = '[REDACTED]';
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MASK],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, MASK],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, MASK],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, MASK],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi, `$1 ${MASK}`],
  [/(\b[a-z][a-z0-9+.-]{1,20}:\/\/)[^\s\/@:]{1,200}:[^\s\/@]{1,200}@/gi, `$1${MASK}@`],
  // name=value and name: value pairs whose name looks like a credential.
  [/((?<![A-Za-z0-9_-])(?:[A-Za-z0-9_-]{0,40}(?:api[_-]?key|token|secret|password|passwd|pwd)[A-Za-z0-9_-]{0,20}|authorization|cookie)["']?\s*[:=]\s*["']?)([^\s"',;&]{4,})/gi, `$1${MASK}`],
];

export function redact(text, secrets = []) {
  let result = text;
  // Values the caller knows to be secret are removed literally before the patterns run.
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 6) result = result.split(secret).join(MASK);
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

const TRUNCATED = '... [truncated]';

export function truncate(text, max) {
  return text.length > max ? `${text.slice(0, Math.max(0, max - TRUNCATED.length))}${TRUNCATED}` : text;
}

// Returns clean(value, max): plain, redacted text of at most `max` characters. Non-strings become ''.
export function makeClean(secrets = []) {
  return (value, max) => {
    if (typeof value !== 'string') return '';
    // The pre-cut bounds the regex work; redaction happens before the final cut so no half secret survives.
    const plain = value.slice(0, max * 8 + 4096).replace(ANSI, '').replace(CONTROL, '').replace(INVISIBLE, '');
    return truncate(redact(plain.slice(0, max * 4 + 1024), secrets), max);
  };
}

// Untrusted text as a one-line Markdown code span. Inside a code span GitHub renders no Markdown,
// HTML, links, @mentions or #references, and without a backtick or newline the span cannot be closed.
export function code(text, max = 300) {
  const line = truncate(String(text).replace(/\s+/g, ' ').replace(/`/g, "'").trim(), max);
  return `\`${line === '' ? '(none)' : line}\``;
}
