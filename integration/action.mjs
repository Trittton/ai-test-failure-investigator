// Entry point of the composite action. Inputs arrive as INVESTIGATOR_ACTION_* environment variables
// (set by action.yml, never interpolated into a shell line). It reads one Playwright JSON report inside the
// workspace, diagnoses the failures, and writes report.md, report.json, the job summary and the step outputs.
// The exit code is 0 whatever the tests did; it is 1 only when the action itself cannot run (bad input).
// Console lines hold fixed text, enums and numbers only, so report content cannot issue workflow commands.
import { appendFile, lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reportRules } from './report-rules.mjs';
import { fromPlaywright } from './playwright.mjs';
import { renderMarkdown } from './render.mjs';
import { makeClean } from './text.mjs';

const MODES = ['rules', 'model', 'agent'];
const DEFAULT_MODEL = 'local-qwen';
const DEFAULT_BASE_URL = 'http://127.0.0.1:8080/v1';
const DEFAULT_OUTPUT_DIR = 'investigator-report';
const MAX_REPORT_BYTES = 20 * 1024 * 1024;
// A model sees at most this much; a larger run is diagnosed by the rules and labelled.
const MAX_MODEL_ITEMS = 25;
const MAX_MODEL_CHARS = 120_000;
const REQUEST_TIMEOUT_MS = 60_000;
const TOTAL_TIMEOUT_MS = 240_000;

// Only messages of this class are printed.
class InputError extends Error {}

const isLoopback = (host) => host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);

function inside(root, target) {
  const rel = relative(root, target);
  return rel === '' || !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

function readInputs(env) {
  const read = (name) => (typeof env[name] === 'string' ? env[name].trim() : '');
  const path = (name, label, fallback) => {
    const value = read(name) || fallback;
    if (!value) throw new InputError(`Input "${label}" is required`);
    if (value.length > 1000 || /[\x00-\x1f]/.test(value)) throw new InputError(`Input "${label}" is not a valid path`);
    return value;
  };
  const mode = read('INVESTIGATOR_ACTION_MODE') || 'rules';
  if (!MODES.includes(mode)) throw new InputError('Input "mode" must be rules, model or agent');
  return {
    mode,
    structured: read('INVESTIGATOR_ACTION_STRUCTURED') === 'true',
    report: path('INVESTIGATOR_ACTION_REPORT', 'report', ''),
    outputDir: path('INVESTIGATOR_ACTION_OUTPUT_DIR', 'output-dir', DEFAULT_OUTPUT_DIR),
    model: read('INVESTIGATOR_ACTION_MODEL') || DEFAULT_MODEL,
    baseUrl: read('INVESTIGATOR_ACTION_BASE_URL') || DEFAULT_BASE_URL,
    apiKey: read('INVESTIGATOR_ACTION_API_KEY'),
  };
}

// The real path must be a regular file inside the workspace, so "../" and symlinks cannot reach outside it.
async function loadReport(workspace, input) {
  let text;
  try {
    const real = await realpath(resolve(workspace, input));
    if (!inside(workspace, real)) throw new InputError('Input "report" must be a file inside the workspace');
    const info = await stat(real);
    if (!info.isFile()) throw new InputError('Input "report" must be a file inside the workspace');
    if (info.size > MAX_REPORT_BYTES) throw new InputError('The report file is larger than 20 MB');
    text = await readFile(real, 'utf8');
  } catch (error) {
    throw error instanceof InputError ? error : new InputError('Cannot read the report file');
  }
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message would quote the file.
    throw new InputError('The report file is not valid JSON');
  }
}

async function prepareOutputDir(workspace, input) {
  const target = resolve(workspace, input);
  const message = 'Input "output-dir" must be a directory inside the workspace';
  if (!inside(workspace, target)) throw new InputError(message);
  try {
    // Check each parent before creating a child beneath it. Never follow a link out.
    let parent = workspace;
    for (const part of relative(workspace, target).split(sep).filter(Boolean)) {
      parent = join(parent, part);
      try { await mkdir(parent); } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const info = await lstat(parent);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new InputError(message);
    }
    const real = await realpath(target);
    if (!inside(workspace, real)) throw new InputError(message);
    return real;
  } catch (error) {
    throw error instanceof InputError ? error : new InputError('Cannot create the output directory');
  }
}

// Refuses to write through a symlink or over anything that is not a plain file.
async function writeOutput(dir, name, content) {
  const target = join(dir, name);
  const info = await lstat(target).catch(() => null);
  if (info && (!info.isFile() || info.nlink > 1)) throw new InputError('An output file path is not a regular file');
  try {
    await writeFile(target, content, 'utf8');
  } catch {
    throw new InputError('Cannot write the output files');
  }
  return target;
}

// Returns the environment for the existing live adapters, or the reason no request may be sent.
function provider({ model, baseUrl, apiKey }) {
  const invalid = { reason: 'invalid-configuration' };
  if (!/^[\w.:\/@-]{1,120}$/.test(model)) return invalid;
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return invalid;
  }
  const loopback = isLoopback(url.hostname);
  // Test evidence is sent, so plaintext is allowed only to this machine.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return invalid;
  if (url.username || url.password || url.search || url.hash) return invalid;
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) return invalid;
  // No key is ever taken from the environment on the user's behalf.
  if (!apiKey && !loopback) return { reason: 'missing-api-key' };
  return { env: { INVESTIGATOR_MODEL: model, INVESTIGATOR_BASE_URL: baseUrl, INVESTIGATOR_API_KEY: apiKey } };
}

// Maps any failure to a fixed label. Provider text, URLs and model output never leave this function.
function failureReason(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (message === 'deadline' || /^Model request timed out/.test(message)) return 'timeout';
  const status = message.match(/^Model provider returned HTTP (\d{3})$/);
  if (status) return `provider-http-${status[1]}`;
  if (/^Model provider attempted a redirect/.test(message)) return 'provider-redirect';
  if (/^Model request failed/.test(message)) return 'network-error';
  if (/^Model (?:provider reply is too large|reply was truncated)/.test(message)) return 'reply-over-limit';
  return 'invalid-model-answer';
}

async function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('deadline')), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Returns { engine, response, fallback, steps }. Any model problem ends in the rules diagnosis, labelled.
async function diagnose(bundle, inputs, { requestTimeoutMs, totalTimeoutMs }) {
  if (bundle.items.length === 0) return { engine: 'none', response: { groups: [] }, fallback: null, steps: [] };
  const byRules = (fallback) => ({ engine: 'rules', response: reportRules(bundle), fallback, steps: [] });
  if (inputs.mode === 'rules') return byRules(null);
  if (bundle.items.length > MAX_MODEL_ITEMS || JSON.stringify(bundle).length > MAX_MODEL_CHARS) return byRules('input-over-limit');
  const target = provider(inputs);
  if (target.reason) return byRules(target.reason);

  try {
    const run = async () => {
      if (inputs.structured) {
        const { constrained } = await import('./structured.mjs');
        return constrained(bundle, inputs.mode, target.env, requestTimeoutMs);
      }
      if (inputs.mode === 'model') {
        const { generate } = await import('../core/live.mjs');
        return { response: await generate(bundle, { env: target.env, timeoutMs: requestTimeoutMs }), steps: [] };
      }
      const [{ createAsk }, { investigateReport }] = await Promise.all([import('../trace/live.mjs'), import('./agent.mjs')]);
      // At most 3 evidence rounds, 1 final answer and 1 format repair: 5 requests.
      return investigateReport(bundle, createAsk({ env: target.env, timeoutMs: requestTimeoutMs, recover: true }));
    };
    const { response, steps } = await withDeadline(run(), totalTimeoutMs);
    return { engine: inputs.mode, response, fallback: null, steps };
  } catch (error) {
    return byRules(failureReason(error));
  }
}

// Builds the report.json object. Model text is cleaned and capped like report text.
function buildReport({ inputs, parsed, result, clean }) {
  const { bundle, tests, counts, outcome, omitted, truncated } = parsed;
  const items = new Map(bundle.items.map((item) => [item.id, item]));
  const groups = result.response.groups.map((group) => ({
    ids: [...group.ids],
    cause: group.cause,
    hypothesis: clean(group.hypothesis, 600),
    evidence: group.evidence.slice(0, 6).map((line) => clean(line, 300)),
    nextCheck: clean(group.nextCheck, 400),
  }));
  const used = result.engine === 'model' || result.engine === 'agent';
  return {
    schema: 1,
    tool: 'ai-test-failure-investigator',
    action: {
      engine: result.engine,
      requestedMode: inputs.mode,
      fallback: result.fallback,
      model: used ? clean(inputs.model, 120) : null,
      outcome,
      groups: groups.length,
      analysed: bundle.items.length,
      omitted,
      truncated,
      agentReads: result.steps.length,
      limits: { modelItems: MAX_MODEL_ITEMS, modelChars: MAX_MODEL_CHARS, agentRounds: inputs.structured ? 1 : 3, agentReads: inputs.structured ? 6 : 18 },
    },
    counts,
    groups,
    tests: tests.map((test) => ({ ...test, title: items.get(test.id).title, attempts: [...items.get(test.id).attempts] })),
    // What the agent chose to read and why; the evidence itself is not repeated.
    agentSteps: result.steps.map(({ round, id, tool, reason }) => ({ round, id, tool, reason: clean(reason, 300) })),
  };
}

// Returns the exit code. `log` and the timeouts are injectable for tests.
export async function main({ env = process.env, log = console.log, requestTimeoutMs = REQUEST_TIMEOUT_MS, totalTimeoutMs = TOTAL_TIMEOUT_MS } = {}) {
  try {
    const inputs = readInputs(env);
    let workspace;
    try {
      workspace = await realpath(env.GITHUB_WORKSPACE?.trim() || process.cwd());
    } catch {
      throw new InputError('The workspace directory is not available');
    }
    const raw = await loadReport(workspace, inputs.report);
    const clean = makeClean([inputs.apiKey]);
    let parsed;
    try {
      parsed = fromPlaywright(raw, { secrets: [inputs.apiKey] });
    } catch {
      throw new InputError('The report file is not a Playwright JSON report');
    }

    const result = await diagnose(parsed.bundle, inputs, { requestTimeoutMs, totalTimeoutMs });
    const report = buildReport({ inputs, parsed, result, clean });
    const markdown = renderMarkdown(report);

    const dir = await prepareOutputDir(workspace, inputs.outputDir);
    const markdownPath = await writeOutput(dir, 'report.md', markdown);
    const jsonPath = await writeOutput(dir, 'report.json', `${JSON.stringify(report, null, 2)}\n`);

    const { action, counts } = report;
    if (env.GITHUB_STEP_SUMMARY) {
      await appendFile(env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8').catch(() => log('The job summary could not be written.'));
    }
    if (env.GITHUB_OUTPUT) {
      // Enums, numbers and paths checked to hold no control characters: no value can add a line.
      const outputs = {
        engine: action.engine,
        'requested-mode': action.requestedMode,
        fallback: action.fallback ?? '',
        outcome: action.outcome,
        failed: counts.failed,
        flaky: counts.flaky,
        passed: counts.passed,
        skipped: counts.skipped,
        'global-errors': counts.globalErrors,
        groups: action.groups,
        'output-dir': dir,
        'report-md': markdownPath,
        'report-json': jsonPath,
      };
      const lines = Object.entries(outputs).map(([name, value]) => `${name}=${String(value).replace(/[\r\n]/g, '')}`);
      await appendFile(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8').catch(() => log('The step outputs could not be written.'));
    }
    if (action.fallback) log(`::warning::Mode ${action.requestedMode} was not used (${action.fallback}); the offline rules produced the diagnosis.`);
    log(`AI Test Failure Investigator: outcome=${action.outcome} engine=${action.engine} failed=${counts.failed} flaky=${counts.flaky} groups=${action.groups}`);
    return 0;
  } catch (error) {
    // Anything else may quote the report or a path, so it is not printed.
    log(`::error::AI Test Failure Investigator: ${error instanceof InputError ? error.message : 'the report could not be processed'}`);
    return 1;
  }
}

function isEntry() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
  } catch {
    return false;
  }
}

if (isEntry()) {
  // exit() ends a request that lost against the deadline; every file write above has been awaited.
  process.exit(await main());
}
