// Live call to an OpenAI-compatible /chat/completions endpoint chosen by the user.
// Error messages never include the key, the URL or provider response text.
import { prompt, validateResponse } from './investigate.mjs';
import { visualText } from '../vision/attach.mjs';

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434/v1';
const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_REPLY_BYTES = 2_000_000;

const isLoopback = (host) => host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);

function config(env) {
  const model = env.INVESTIGATOR_MODEL?.trim();
  if (!model) throw new Error('INVESTIGATOR_MODEL is required');
  let url;
  try {
    url = new URL(env.INVESTIGATOR_BASE_URL?.trim() || DEFAULT_BASE_URL);
  } catch {
    throw new Error('INVESTIGATOR_BASE_URL is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('INVESTIGATOR_BASE_URL must use http or https');
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('INVESTIGATOR_BASE_URL must not contain credentials, a query or a fragment');
  }
  const apiKey = env.INVESTIGATOR_API_KEY?.trim();
  if (apiKey && url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new Error('Refusing to send INVESTIGATOR_API_KEY over plaintext http to a non-loopback host; use https');
  }
  // An invalid header value would make fetch quote it in its own error.
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('INVESTIGATOR_API_KEY contains invalid characters');
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  return { url, model, apiKey };
}

async function readLimited(reply) {
  const chunks = [];
  let size = 0;
  for await (const chunk of reply.body ?? []) {
    size += chunk.length;
    if (size > MAX_REPLY_BYTES) throw new Error('Model provider reply is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text, message) {
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message would quote the reply.
    throw new Error(message);
  }
}

// Each image must belong to the item at the same position, so labels cannot be mismatched.
function visualContent(bundle, images) {
  const text = visualText(bundle);
  const paired = Array.isArray(images) && images.length === bundle.items.length
    && bundle.items.every((item, i) => images[i]?.id === item.id && typeof images[i].base64 === 'string');
  if (!paired) throw new Error('Screenshots do not match the evidence items');
  return [
    { type: 'text', text },
    ...images.flatMap(({ id, base64 }) => [
      { type: 'text', text: `Screenshot for ${id}` },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } },
    ]),
  ];
}

// Images are sent only when the caller passes `screenshots`; otherwise the request is text only.
export async function generate(bundle, { env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, screenshots } = {}) {
  const content = screenshots === undefined ? prompt(bundle) : visualContent(bundle, screenshots);
  const { url, model, apiKey } = config(env);
  if (screenshots && url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new Error('Screenshots require HTTPS outside loopback');
  }
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;

  const signal = AbortSignal.timeout(timeoutMs);
  let text;
  try {
    const reply = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature: 0, stream: false }),
      redirect: 'manual',
      signal,
    });
    if (!reply.ok) {
      await reply.body?.cancel();
      const redirected = reply.status >= 300 && reply.status < 400;
      throw new Error(redirected
        ? 'Model provider attempted a redirect, which is not followed'
        : `Model provider returned HTTP ${reply.status}`);
    }
    text = await readLimited(reply);
  } catch (error) {
    if (signal.aborted) throw new Error(`Model request timed out after ${timeoutMs} ms`);
    if (error.message.startsWith('Model provider')) throw error;
    const code = /^[A-Z_]+$/.test(error.cause?.code ?? '') ? ` (${error.cause.code})` : '';
    throw new Error(`Model request failed${code}`);
  }

  const choice = parseJson(text, 'Model provider returned invalid JSON')?.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('Model reply was truncated by the token limit');
  const answer = choice?.message?.content;
  if (typeof answer !== 'string') throw new Error('Model provider reply has no message content');
  // Tolerate one code fence around the whole answer; anything else must be pure JSON.
  const bare = answer.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i, '$1');
  const response = parseJson(bare, 'Model answer is not strict JSON');
  try {
    return validateResponse(bundle, response);
  } catch {
    throw new Error('Model answer does not match the response contract');
  }
}
