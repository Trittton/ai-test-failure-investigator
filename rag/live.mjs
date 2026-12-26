// Retrieval-augmented diagnosis of one CI failure against a caller-provided history of resolved failures.
// Usage: node rag/live.mjs <query.json> <history.json> [--live]
// Without --live nothing is sent anywhere: the retrieved context is printed as a preview.
// With --live the incident and the retrieved context go to the endpoint configured for trace/live.mjs.
// Error messages never include a path, file content, the key, the URL or provider response text.
import { time } from './retrieve.mjs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = 'Usage: node rag/live.mjs <query.json> <history.json> [--live]';
const MAX_QUERY_BYTES = 256 * 1024;
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
const MAX_HISTORY_ITEMS = 2000;
const MAX_REPO_LENGTH = 200;
const MAX_FIX_LENGTH = 20_000;
const ID = /^[0-9a-f]{10}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const INPUT_FIELDS = ['id', 'step', 'diagnostic', 'context', 'environment'];
const LISTS = ['diagnostic', 'context', 'environment'];

// Only messages of this class are printed. They are written here and never quote input.
class CliError extends Error {}

const fail = (message) => { throw new CliError(message); };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';

// Reads at most `maxBytes` even when the file grows after the size check.
async function readJson(path, name, maxBytes) {
  let handle;
  let text;
  try {
    handle = await open(path, 'r');
    const info = await handle.stat();
    if (!info.isFile()) fail(`The ${name} path is not a regular file`);
    if (info.size > maxBytes) fail(`The ${name} file is larger than ${maxBytes} bytes`);
    const buffer = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > info.size) fail(`The ${name} file changed while it was being read`);
    text = buffer.toString('utf8', 0, length);
  } catch (error) {
    if (error instanceof CliError) throw error;
    return fail(`Cannot read the ${name} file`);
  } finally {
    await handle?.close().catch(() => {});
  }
  // Files saved by Windows tools often start with a byte order mark.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message would quote the input.
    return fail(`The ${name} file is not valid JSON`);
  }
}

function exactFields(value, fields, label) {
  if (!isObject(value)) fail(`${label}: expected an object`);
  const own = Object.keys(value);
  if (own.length !== fields.length || !fields.every((field) => Object.hasOwn(value, field))) {
    fail(`${label}: expected exactly the fields ${fields.join(', ')}`);
  }
}

function text(value, label, maxLength) {
  if (!isText(value)) fail(`${label}: expected non-empty text`);
  if (value.length > maxLength) fail(`${label}: longer than ${maxLength} characters`);
  return value;
}

function timestamp(value, label) {
  if (typeof value !== 'string' || !TIMESTAMP.test(value) || Number.isNaN(time(value))) {
    fail(`${label}: expected an ISO 8601 timestamp such as 2026-01-31T12:00:00Z`);
  }
  return value;
}

// Same shape as the input of ci/agent.mjs. Returns a private copy that holds only the known fields.
function readInput(input, label) {
  exactFields(input, INPUT_FIELDS, label);
  if (typeof input.id !== 'string' || !ID.test(input.id)) fail(`${label}.id: expected 10 lowercase hex characters`);
  if (!isText(input.step)) fail(`${label}.step: expected non-empty text`);
  const copy = { id: input.id, step: input.step };
  for (const field of LISTS) {
    const lines = input[field];
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) {
      fail(`${label}.${field}: expected an array of strings`);
    }
    copy[field] = [...lines];
  }
  if (!copy.diagnostic.some(isText)) fail(`${label}.diagnostic: must not be empty`);
  return copy;
}

function readQuery(value) {
  exactFields(value, ['repo', 'failedAt', 'input'], 'query');
  return {
    repo: text(value.repo, 'query.repo', MAX_REPO_LENGTH),
    failedAt: timestamp(value.failedAt, 'query.failedAt'),
    input: readInput(value.input, 'query.input'),
  };
}

function readHistory(value) {
  if (!Array.isArray(value)) fail('history: expected an array');
  if (value.length > MAX_HISTORY_ITEMS) fail(`history: more than ${MAX_HISTORY_ITEMS} entries`);
  const seen = new Set();
  return value.map((entry, index) => {
    const label = `history[${index}]`;
    exactFields(entry, ['repo', 'resolvedAt', 'input', 'fix'], label);
    const copy = {
      repo: text(entry.repo, `${label}.repo`, MAX_REPO_LENGTH),
      resolvedAt: timestamp(entry.resolvedAt, `${label}.resolvedAt`),
      input: readInput(entry.input, `${label}.input`),
      fix: text(entry.fix, `${label}.fix`, MAX_FIX_LENGTH),
    };
    // Context is looked up by id, so an id may appear only once.
    if (seen.has(copy.input.id)) fail(`${label}.input.id: duplicates an earlier entry`);
    seen.add(copy.input.id);
    return copy;
  });
}

async function load(specifier, label, names) {
  let module;
  try {
    module = await import(specifier);
  } catch {
    return fail(`The ${label} module is not available`);
  }
  if (!names.every((name) => typeof module[name] === 'function')) fail(`The ${label} module is incomplete`);
  return module;
}

// Check the retrieval result before printing or sending it.
async function retrieveContext(query, history, deps) {
  const injected = typeof deps.retrieve === 'function' && typeof deps.contextFor === 'function';
  const { retrieve, contextFor } = injected ? deps : await load('./retrieve.mjs', 'retrieval', ['retrieve', 'contextFor']);
  const known = new Set(history.map((entry) => entry.input.id));
  let hits;
  let context;
  try {
    hits = await retrieve(query, history);
    context = Array.isArray(hits) ? await contextFor(hits, history) : null;
  } catch {
    return fail('Retrieval failed');
  }
  const validHit = (hit) => isObject(hit) && known.has(hit.id) && Number.isFinite(hit.score) && Array.isArray(hit.terms);
  const validItem = (item) => isObject(item) && known.has(item.id) && typeof item.fix === 'string';
  if (!Array.isArray(hits) || !hits.every(validHit) || !Array.isArray(context) || !context.every(validItem)) {
    fail('Retrieval returned an unexpected result');
  }
  return { hits, context };
}

// trace/live.mjs marks its printable messages with a SafeError class that it does not export.
const safeMessage = (error, fallback) => (
  error?.constructor?.name === 'SafeError' && typeof error.message === 'string' ? error.message : fallback
);

// Applies the endpoint rules of trace/live.mjs: https outside loopback, a timeout, no redirects, a bounded reply.
async function createLiveAsk(env, timeoutMs) {
  const { createAsk } = await load('../trace/live.mjs', 'model client', ['createAsk']);
  try {
    return createAsk({ env, timeoutMs });
  } catch (error) {
    return fail(safeMessage(error, 'The model settings are invalid'));
  }
}

// Marks failures of the model call, so they can be told apart from an answer the protocol rejected.
const guarded = (ask) => async (...args) => {
  try {
    return await ask(...args);
  } catch (error) {
    return fail(safeMessage(error, 'Model request failed'));
  }
};

// Returns the exit code. `retrieve` with `contextFor`, `runRag` and `ask` are injectable for tests.
export async function main(args, deps = {}) {
  const { env = process.env, out = console.log, err = console.error } = deps;
  const flags = args.filter((arg) => arg === '--live');
  const paths = args.filter((arg) => arg !== '--live');
  if (flags.length > 1 || paths.length !== 2 || paths.some((arg) => typeof arg !== 'string' || arg === '' || arg.startsWith('--'))) {
    err(USAGE);
    return 2;
  }
  const live = flags.length === 1;
  try {
    const query = readQuery(await readJson(paths[0], 'query', MAX_QUERY_BYTES));
    const history = readHistory(await readJson(paths[1], 'history', MAX_HISTORY_BYTES));
    // Settings are checked before any work is done. Nothing is sent until the protocol calls ask.
    const ask = live ? guarded(deps.ask ?? await createLiveAsk(env, deps.timeoutMs)) : null;
    const { hits, context } = await retrieveContext(query, history, deps);
    const summary = { query: { id: query.input.id, repo: query.repo, failedAt: query.failedAt }, hits, context };
    if (!live) {
      out(JSON.stringify({ mode: 'preview', ...summary }, null, 2));
      return 0;
    }
    const runRag = deps.runRag ?? (await load('./protocol.mjs', 'diagnosis protocol', ['runRag'])).runRag;
    let run;
    try {
      run = await runRag(query.input, context, ask);
    } catch (error) {
      if (error instanceof CliError) throw error;
      // A protocol error may quote the model's answer.
      return fail('The model did not return a valid diagnosis');
    }
    out(JSON.stringify({ mode: 'live', ...summary, run }, null, 2));
    return 0;
  } catch (error) {
    err(`RAG diagnosis failed: ${error instanceof CliError ? error.message : 'the run could not be completed'}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
