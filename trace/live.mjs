// Optional live trace agent against an OpenAI-compatible /chat/completions endpoint chosen by the user.
// Usage: node trace/live.mjs <evidence.json> <sanitized-traces.json> <screens-dir>
// Error messages never include the key, the URL, a path or provider response text.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBundle } from '../core/investigate.mjs';
import { withFormatRetry } from './format.mjs';
import { screenshots } from '../vision/attach.mjs';

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434/v1';
const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_REPLY_BYTES = 2_000_000;
const SIGNALS = ['actions', 'network', 'console', 'dom'];
const USAGE = 'Usage: node trace/live.mjs <evidence.json> <sanitized-traces.json> <screens-dir>';

// Only messages of this class are safe to print.
class SafeError extends Error {}

const isLoopback = (host) => host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function config(env) {
  const model = env.INVESTIGATOR_MODEL?.trim();
  if (!model) throw new SafeError('INVESTIGATOR_MODEL is required');
  let url;
  try {
    url = new URL(env.INVESTIGATOR_BASE_URL?.trim() || DEFAULT_BASE_URL);
  } catch {
    throw new SafeError('INVESTIGATOR_BASE_URL is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SafeError('INVESTIGATOR_BASE_URL must use http or https');
  if (url.username || url.password || url.search || url.hash) {
    throw new SafeError('INVESTIGATOR_BASE_URL must not contain credentials, a query or a fragment');
  }
  // Traces and screenshots are sent, so plaintext never leaves this machine, with or without a key.
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new SafeError('INVESTIGATOR_BASE_URL must use https outside loopback');
  }
  const apiKey = env.INVESTIGATOR_API_KEY?.trim();
  // An invalid header value would make fetch quote it in its own error.
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) throw new SafeError('INVESTIGATOR_API_KEY contains invalid characters');
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  return { url, model, apiKey };
}

async function readLimited(reply) {
  const chunks = [];
  let size = 0;
  for await (const chunk of reply.body ?? []) {
    size += chunk.length;
    if (size > MAX_REPLY_BYTES) throw new SafeError('Model provider reply is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text, message) {
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message would quote the input.
    throw new SafeError(message);
  }
}

// Ids become labels in the request, so only the opaque form is accepted.
function imageParts(images) {
  const valid = Array.isArray(images) && Array.from(images).every((image) => (
    typeof image?.id === 'string' && /^[0-9a-f]{10,12}$/.test(image.id)
    && typeof image.base64 === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)
  ));
  if (!valid) throw new SafeError('Requested screenshots are invalid');
  return images.flatMap(({ id, base64 }) => [
    { type: 'text', text: `Screenshot for ${id}` },
    { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } },
  ]);
}

// Returns ask(text, images): one request per call. The engine validates the parsed answer and limits the calls.
export function createAsk({ env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, recover = false, responseFormat } = {}) {
  const { url, model, apiKey } = config(env);
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;

  const send = async function ask(text, images = []) {
    if (typeof text !== 'string') throw new SafeError('The model request has no text');
    const parts = imageParts(images);
    const content = parts.length ? [{ type: 'text', text }, ...parts] : text;
    const signal = AbortSignal.timeout(timeoutMs);
    let body;
    try {
      const reply = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature: 0, stream: false,
          ...(responseFormat ? { response_format: responseFormat } : {}) }),
        redirect: 'manual',
        signal,
      });
      if (!reply.ok) {
        await reply.body?.cancel();
        const redirected = reply.status >= 300 && reply.status < 400;
        throw new SafeError(redirected
          ? 'Model provider attempted a redirect, which is not followed'
          : `Model provider returned HTTP ${reply.status}`);
      }
      body = await readLimited(reply);
    } catch (error) {
      if (signal.aborted) throw new SafeError(`Model request timed out after ${timeoutMs} ms`);
      if (error instanceof SafeError) throw error;
      const code = /^[A-Z_]+$/.test(error.cause?.code ?? '') ? ` (${error.cause.code})` : '';
      throw new SafeError(`Model request failed${code}`);
    }

    const choice = parseJson(body, 'Model provider returned invalid JSON')?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new SafeError('Model reply was truncated by the token limit');
    const answer = choice?.message?.content;
    if (typeof answer !== 'string') throw new SafeError('Model provider reply has no message content');
    // Tolerate one code fence around the whole answer; anything else must be pure JSON.
    const bare = answer.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i, '$1');
    return bare;
  };
  if (recover) return withFormatRetry(send);
  return async (...args) => parseJson(await send(...args), 'Model answer is not strict JSON');
}

async function readInput(path, name) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new SafeError(`Cannot read the ${name} file`);
  }
  return parseJson(text, `The ${name} file is not valid JSON`);
}

// Records are rebuilt from the four signal lists and the screenshot, so nothing else can reach the engine.
export async function load(evidencePath, tracesPath, screensDir) {
  const bundle = await readInput(evidencePath, 'evidence');
  try {
    validateBundle(bundle);
  } catch {
    throw new SafeError('The evidence file does not match the bundle contract');
  }
  const signals = await readInput(tracesPath, 'traces');
  const isRecord = (record) => isObject(record)
    && Object.keys(record).length === SIGNALS.length
    && SIGNALS.every((key) => Array.isArray(record[key]) && record[key].every((entry) => typeof entry === 'string'));
  if (!isObject(signals) || !bundle.items.every(({ id }) => Object.hasOwn(signals, id) && isRecord(signals[id]))) {
    throw new SafeError('The traces file needs actions, network, console and dom string lists for every evidence id');
  }
  let images;
  try {
    images = await screenshots(bundle, screensDir);
  } catch (error) {
    // attach.mjs messages never include a path or file content.
    throw new SafeError(error.message);
  }
  const traces = Object.fromEntries(images.map(({ id, base64 }) => [id, { ...signals[id], screen: base64 }]));
  return { bundle, traces };
}

// Returns the exit code. `investigate` is injectable so the adapter can be tested with a stub.
export async function main(args, { env = process.env, investigate, out = console.log, err = console.error } = {}) {
  if (args.length !== 3 || args.some((arg) => arg === '' || arg.startsWith('--'))) {
    err(USAGE);
    return 2;
  }
  try {
    const ask = createAsk({ env, recover:true });
    const { bundle, traces } = await load(...args);
    const engine = investigate ?? (await import('./agent.mjs')).investigate;
    out(JSON.stringify(await engine(bundle, traces, ask), null, 2));
    return 0;
  } catch (error) {
    // Anything else may quote model output or evidence, so it is not printed.
    err(`Investigation failed: ${error instanceof SafeError ? error.message : 'the agent could not complete the run'}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
