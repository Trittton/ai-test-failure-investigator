// Markdown for the job summary and report.md. Every untrusted string goes through code(),
// so it cannot add Markdown, HTML, links, @mentions or #references. Counts and enums are printed as they are.
import { code } from './text.mjs';

const MAX_GROUPS = 30;
const MAX_TESTS = 20;
const MAX_CHARS = 200_000;
const CAUSE = { product: 'Product', test: 'Test', infrastructure: 'Infrastructure', unknown: 'Unknown' };
const ENGINE = {
  rules: 'offline rules',
  model: 'model, one direct request',
  agent: 'model, bounded investigation over report text',
};

function testLine(test) {
  const tags = [test.kind, ...(test.timedOut ? ['timed out'] : []), `attempts: ${test.attempts.join(', ')}`];
  const where = test.file ? ` ${code(test.line === null ? test.file : `${test.file}:${test.line}`, 200)}` : '';
  return `  - ${code(test.title, 200)}${where} (${tags.join('; ')})`;
}

export function renderMarkdown(report) {
  const { action, counts, groups, tests } = report;
  const byId = new Map(tests.map((test) => [test.id, test]));
  const out = ['## AI Test Failure Investigator', ''];

  out.push(`**Playwright report** · ${action.outcome}`, '');
  out.push('| Failed | Flaky | Passed | Skipped | Timed out | Global errors |', '| ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${counts.failed} | ${counts.flaky} | ${counts.passed} | ${counts.skipped} | ${counts.timedOut} | ${counts.globalErrors} |`, '');

  if (action.engine === 'none') {
    out.push('No failed or flaky tests were found in the report.', '');
  } else {
    const model = action.model ? ` ${code(action.model, 120)}` : '';
    out.push(`**Engine:** ${ENGINE[action.engine]}${model}`, '');
    if (action.fallback) {
      out.push(`> **Fallback:** mode \`${action.requestedMode}\` was requested but not used (\`${action.fallback}\`). `
        + 'This diagnosis comes from the offline rules.', '');
    }
  }

  for (const [index, group] of groups.slice(0, MAX_GROUPS).entries()) {
    const count = group.ids.length;
    out.push(`### ${index + 1}. ${CAUSE[group.cause]} (${count} ${count === 1 ? 'item' : 'items'})`, '');
    out.push(`- **Hypothesis:** ${code(group.hypothesis, 600)}`);
    out.push(`- **Next check:** ${code(group.nextCheck, 400)}`);
    out.push('- **Evidence:**', ...group.evidence.map((line) => `  - ${code(line, 300)}`));
    out.push('- **Tests:**', ...group.ids.slice(0, MAX_TESTS).map((id) => testLine(byId.get(id))));
    if (count > MAX_TESTS) out.push(`  - and ${count - MAX_TESTS} more (see report.json)`);
    out.push('');
  }
  if (groups.length > MAX_GROUPS) out.push(`${groups.length - MAX_GROUPS} more groups are in report.json.`, '');

  if (action.omitted > 0 || action.truncated) {
    out.push(`> **Limits:** ${action.omitted} failure(s) were counted but not analysed`
      + `${action.truncated ? ', and the report was too large or too deep to read in full' : ''}.`, '');
  }
  out.push('_Confirm each hypothesis before changing code._', '');

  const markdown = out.join('\n');
  if (markdown.length <= MAX_CHARS) return markdown;
  // Cut on a line end so no code span is left open.
  return `${markdown.slice(0, markdown.lastIndexOf('\n', MAX_CHARS))}\n\n_Summary cut here; see report.json._\n`;
}
