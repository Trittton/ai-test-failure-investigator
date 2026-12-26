// Turns one Playwright 1.57 trace.zip from the local lab into short, model-ready text.
// Everything is read in memory. Only trace.trace and trace.network are opened.
// Output uses an allow-list: no sources, stacks, action values, bodies, headers, queries or raw HTML.
import { createRequire } from 'node:module';

const { yauzl } = createRequire(import.meta.url)('playwright-core/lib/zipBundle');

const WANTED = ['trace.trace', 'trace.network'];
const HOSTS = new Set(['shop.test', 'inventory.shop.test']); // lab/shop.mjs
const MAIN_HOST = 'shop.test';
const MAX_ENTRIES = 5000;
const MAX_BYTES = 16 * 1024 * 1024; // per decompressed entry
const MAX_LINE = 160;
const MAX_DEPTH = 200;
const MAX_VISITS = 20000; // also stops reference loops
const CAPS = { actions: 40, network: 40, console: 20, dom: 120 };

const fail = (message) => {
  throw new Error(`Invalid trace: ${message}`);
};

function readEntries(path) {
  return new Promise((resolve, reject) => {
    const broken = (message) => new Error(`Invalid trace: ${message}`);
    yauzl.open(path, { lazyEntries: true }, (openError, zip) => {
      // Library errors can contain machine paths, so they are not passed on.
      if (openError) return reject(broken('cannot open the zip archive'));
      const found = new Map();
      const seen = new Set();
      let count = 0;
      const stop = (message) => {
        zip.close();
        reject(broken(message));
      };
      if (zip.entryCount > MAX_ENTRIES) return stop('too many zip entries');
      zip.on('error', () => stop('damaged zip archive'));
      zip.on('entry', (entry) => {
        if (++count > MAX_ENTRIES) return stop('too many zip entries');
        const name = entry.fileName;
        if (!WANTED.includes(name)) return zip.readEntry();
        if (seen.has(name)) return stop(`duplicate ${name}`);
        seen.add(name);
        if (entry.uncompressedSize > MAX_BYTES) return stop(`${name} is too large`);
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return stop(`cannot read ${name}`);
          const chunks = [];
          let size = 0;
          stream.on('error', () => stop(`cannot read ${name}`));
          stream.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BYTES) {
              stream.destroy();
              return stop(`${name} is too large`);
            }
            chunks.push(chunk);
          });
          stream.on('end', () => {
            found.set(name, Buffer.concat(chunks).toString('utf8'));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => {
        const missing = WANTED.find((name) => !found.has(name));
        if (missing) return reject(broken(`missing ${missing}`));
        resolve(found);
      });
      zip.readEntry();
    });
  });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const parseLines = (text, name) => text.split('\n').filter((line) => line.trim()).map((line) => {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    fail(`bad JSON in ${name}`);
  }
  if (!isObject(event) || typeof event.type !== 'string') fail(`bad event in ${name}`);
  return event;
});

// A fixture URL becomes its path only. The query and fragment are always dropped.
function localPath(value) {
  if (value === 'about:blank') return 'about:blank'; // Inline setContent fixtures
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (!['http:', 'https:'].includes(url.protocol) || !HOSTS.has(url.hostname)) return undefined;
  return `${url.hostname === MAIN_HOST ? '' : url.hostname}${url.pathname}`;
}

const clip = (s, n = MAX_LINE) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// One safe line of free text.
const clean = (value) => String(value ?? '')
  .replace(/\u001b\[[0-9;]*m/g, '')
  .trim()
  .split('\n')[0]
  .replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, (url) => localPath(url) ?? '<url>')
  .replace(/\bfile:\/\/[^\s'"<>)]+/gi, '<path>')
  .replace(/\b[A-Za-z]:[\\/][^\s'"<>)]*/g, '<path>')
  .replace(/(^|[\s'"(])\/(?:home|Users|tmp|var|private)\/[^\s'"<>)]*/g, '$1<path>')
  .replace(/(\/[\w./-]*)\?[^\s'"<>)]*/g, '$1')
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
  .replace(/\s+/g, ' ')
  .trim();

// Join repeats (polling checks), then keep the newest lines.
function compact(lines, cap) {
  const runs = [];
  for (const line of lines) {
    const last = runs.at(-1);
    if (last?.line === line) last.times++;
    else runs.push({ line, times: 1 });
  }
  return runs.slice(-cap).map(({ line, times }) => {
    const suffix = times > 1 ? ` (x${times})` : '';
    return clip(line, MAX_LINE - suffix.length) + suffix;
  });
}

function actionLines(events) {
  const results = new Map(events.filter((e) => e.type === 'after').map((e) => [e.callId, e]));
  return events.filter((e) => e.type === 'before').map((e) => {
    const selector = typeof e.params?.selector === 'string' ? ` ${clip(clean(e.params.selector), 80)}` : '';
    const after = results.get(e.callId);
    const outcome = !after ? 'unfinished' : after.error ? `error: ${clean(after.error.message) || 'unknown'}` : 'ok';
    return `${clean(`${e.class}.${e.method}`)}${selector} -> ${outcome}`;
  });
}

function networkLines(events) {
  const lines = [];
  for (const { type, snapshot } of events) {
    if (type !== 'resource-snapshot') continue;
    const { request, response } = snapshot ?? {};
    const path = localPath(request?.url);
    if (path === undefined) continue;
    const method = /^[A-Z]{3,10}$/.test(request.method) ? request.method : 'HTTP';
    const error = clean(response?._failureText);
    const status = response?.status > 0 ? String(response.status) : '';
    lines.push(`${method} ${path} -> ${[status, error].filter(Boolean).join(' ') || 'no response'}`);
  }
  return lines;
}

function consoleLines(events) {
  const lines = [];
  for (const e of events) {
    if (e.type === 'console' && ['error', 'warning'].includes(e.messageType)) {
      lines.push(`${e.messageType}: ${clean(e.text)}`);
    } else if (e.type === 'event' && e.method === 'pageError') {
      const error = e.params?.error;
      lines.push(`uncaught: ${clean(error?.error?.message ?? error?.value) || 'unknown error'}`);
    }
  }
  return lines;
}

// Snapshot nodes are a string (text) or [TAG, attributes, ...children].
// A subtree that did not change is stored as [[snapshotsAgo, nodeIndex]].
const isReference = (node) => Array.isArray(node) && Array.isArray(node[0]);
const isElement = (node) => Array.isArray(node) && typeof node[0] === 'string';

// nodeIndex counts text and element nodes in postorder. References are not counted.
function postorder(root) {
  const nodes = [];
  const visit = (node, depth) => {
    if (depth > MAX_DEPTH) fail('DOM is too deep');
    if (isElement(node)) for (const child of node.slice(2)) visit(child, depth + 1);
    else if (typeof node !== 'string') return;
    nodes.push(node);
  };
  visit(root, 0);
  return nodes;
}

// Rebuild the full tree of snapshots[last] from it and the records before it.
function resolveTree(snapshots) {
  const cache = new Map();
  let visits = 0;
  const visit = (node, at, depth) => {
    if (++visits > MAX_VISITS || depth > MAX_DEPTH) fail('DOM is too large');
    if (typeof node === 'string') return node;
    if (isReference(node)) {
      const [ago, index] = node[0];
      const target = at - ago;
      if (!Number.isInteger(ago) || ago < 0 || target < 0) fail('broken DOM reference');
      if (!cache.has(target)) cache.set(target, postorder(snapshots[target].html));
      const found = cache.get(target)[index];
      if (found === undefined) fail('broken DOM reference');
      return visit(found, target, depth + 1);
    }
    if (!isElement(node)) fail('bad DOM node');
    const [tag, attributes, ...children] = node;
    return {
      tag: tag.toUpperCase(),
      attributes: isObject(attributes) ? attributes : {},
      children: children.map((child) => visit(child, at, depth + 1)),
    };
  };
  return visit(snapshots.at(-1).html, snapshots.length - 1, 0);
}

const SKIPPED = new Set(['HEAD', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'BASE', 'TITLE']);
const ROLES = {
  A: 'link', BUTTON: 'button', SELECT: 'combobox', OPTION: 'option', TEXTAREA: 'textbox', P: 'paragraph',
  H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading',
  UL: 'list', OL: 'list', LI: 'listitem', TABLE: 'table', TR: 'row', TD: 'cell', TH: 'columnheader',
  IMG: 'img', FORM: 'form', DIALOG: 'dialog', HEADER: 'banner', NAV: 'navigation', MAIN: 'main',
};
const INPUT_ROLES = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button' };
const SHOWN = /^(?:id|type|name|placeholder|alt|title|disabled|readonly|required|hidden|data-testid|aria-[a-z]+)$/;
const SECRET = /pass|e-?mail|user|token|secret|auth|card|cvc/i;

function describe({ tag, attributes, children }) {
  const type = String(attributes.type ?? '').toLowerCase();
  const role = attributes.role ? clean(attributes.role)
    : tag === 'INPUT' ? INPUT_ROLES[type] ?? 'textbox'
      : ROLES[tag] ?? tag.toLowerCase();
  const text = clean(children.filter((c) => typeof c === 'string').join(' ').replace(/\s+/g, ' '));
  const parts = [role];
  for (const [name, value] of Object.entries(attributes)) {
    if (!SHOWN.test(name)) continue;
    const shown = clip(clean(value), 60);
    parts.push(name === 'id' ? `#${shown}` : shown ? `[${name}=${shown}]` : `[${name}]`);
  }
  if (text && tag !== 'TEXTAREA') parts.push(JSON.stringify(clip(text, 100)));
  const value = attributes.__playwright_value_;
  const toggle = type === 'checkbox' || type === 'radio';
  if ((tag === 'INPUT' || tag === 'TEXTAREA') && typeof value === 'string' && !toggle) {
    const secret = [type, attributes.id, attributes.name, attributes.autocomplete].some((v) => SECRET.test(v ?? ''))
      || type === 'hidden';
    parts.push(`value=${value && secret ? '[redacted]' : JSON.stringify(clip(clean(value), 80))}`);
  }
  if (attributes.__playwright_checked_ === 'true') parts.push('[checked]');
  if (attributes.__playwright_selected_ === 'true') parts.push('[selected]');
  // Plain wrappers say nothing. Elements with an id are kept even when empty.
  const informative = parts.length > 1 || ['button', 'textbox', 'combobox', 'link', 'checkbox', 'radio'].includes(role);
  return informative ? parts.join(' ') : undefined;
}

function domLines(events) {
  const snapshots = events.filter((e) => e.type === 'frame-snapshot').map((e) => e.snapshot);
  if (!snapshots.every(isObject)) fail('bad DOM snapshot');
  const last = snapshots.findLast((s) => s.isMainFrame);
  if (!last) fail('no DOM snapshot of the main page');
  if (localPath(last.frameUrl) === undefined) fail('the final page is not a lab fixture page');
  const root = resolveTree(snapshots.filter((s) => s.frameId === last.frameId));

  const lines = [`page ${localPath(last.frameUrl)}`];
  const walk = (node, depth, hidden) => {
    if (typeof node === 'string' || SKIPPED.has(node.tag)) return;
    if (node.tag === 'TEMPLATE' && !('__playwright_shadow_root_' in node.attributes)) return;
    const isHidden = hidden || 'hidden' in node.attributes;
    const line = describe(node);
    if (line) {
      const note = hidden ? ' (inside hidden)' : '';
      lines.push(clip(`${'  '.repeat(Math.min(depth, 6))}${line}`, MAX_LINE - note.length) + note);
    }
    for (const child of node.children) walk(child, depth + (line ? 1 : 0), isHidden);
  };
  walk(root, 0, false);
  if (lines.length === 1) fail('the final DOM is empty');
  if (lines.length <= CAPS.dom) return lines;
  const kept = CAPS.dom - 1;
  return [...lines.slice(0, kept), `(${lines.length - kept} more lines omitted)`];
}

export async function extract(path) {
  const files = await readEntries(path);
  const trace = parseLines(files.get('trace.trace'), 'trace.trace');
  const network = parseLines(files.get('trace.network'), 'trace.network');
  const result = {
    actions: compact(actionLines(trace), CAPS.actions),
    network: compact(networkLines(network), CAPS.network),
    console: compact(consoleLines(trace), CAPS.console), // may be empty on a quiet page
    dom: domLines(trace),
  };
  if (!result.actions.length) fail('no actions found');
  if (!result.network.length && result.dom[0] !== 'page about:blank') fail('no lab network requests found');
  return result;
}
