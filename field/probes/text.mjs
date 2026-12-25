// Public functional bug probes for text-processing packages.
// Each `code` string is rendered from the same inputs that `run` passes to the library.

const lit = (value) => JSON.stringify(value);
const github = (path) => `https://github.com/${path}`;

// string-width: the library function is the default export.
const width = (title, text, expected) => ({
  title,
  code: `stringWidth(${lit(text)})`,
  expected,
  run: (lib) => lib.default(text),
});

const inline = (title, source, expected) => ({
  title,
  code: `marked.parseInline(${lit(source)})`,
  expected,
  run: (lib) => lib.parseInline(source),
});

// Returns the number of separate blockquote containers, so unrelated markup does not matter.
const quoteCount = (title, source, expected) => ({
  title,
  code: `marked.parse(${lit(source)}).match(/<blockquote>/g)?.length ?? 0`,
  expected,
  run: (lib) => lib.parse(source).match(/<blockquote>/g)?.length ?? 0,
});

const format = (title, source, expected, options = {}) => {
  const config = { parser: 'markdown', ...options };
  return {
    title,
    code: `await prettier.format(${lit(source)}, ${lit(config)})`,
    expected,
    run: (lib) => lib.format(source, config),
  };
};

const control = (check, correct, reason) => ({ ...check, correct, reason });

export const probes = [
  {
    id: 'vowels',
    package: 'string-width',
    before: '8.3.0',
    after: '9.0.0',
    issue: github('sindresorhus/string-width/releases/tag/v9.0.0'),
    summary: 'Thai SARA AM (U+0E33) and Lao AM (U+0EB3) must occupy their own cell even after a consonant.',
    checks: [
      width('measures the display width of a Thai word', 'ทำงาน', 5),
      width('measures the display width of a Lao phrase', 'ນ້ຳດື່ມ', 4),
    ],
    control: control(
      width('measures the display width of a short Thai verb', 'กิน', 3),
      2,
      'The vowel above the first consonant is a nonspacing mark and takes no cell.',
    ),
  },
  {
    id: 'brackets',
    package: 'marked',
    before: '18.2.0',
    after: '18.2.1',
    issue: github('markedjs/marked/issues/4176'),
    summary: 'A code span inside link text must keep backslashes that precede square brackets.',
    checks: [
      inline(
        'renders a linked code expression',
        String.raw`[${'`'}arr\[0\]${'`'}](/docs/indexing)`,
        String.raw`<a href="/docs/indexing"><code>arr\[0\]</code></a>`,
      ),
      inline(
        'renders a link that mentions a token',
        String.raw`See [the ${'`'}\]${'`'} token](/grammar#close)`,
        String.raw`See <a href="/grammar#close">the <code>\]</code> token</a>`,
      ),
    ],
    control: control(
      inline(
        'renders a link with a bracketed label',
        String.raw`[Release \[beta\] notes](/notes)`,
        String.raw`<a href="/notes">Release \[beta\] notes</a>`,
      ),
      '<a href="/notes">Release [beta] notes</a>',
      'Outside code spans, a backslash before a bracket is an escape and is removed.',
    ),
  },
  {
    id: 'lists',
    package: 'marked',
    before: '18.0.5',
    after: '18.0.6',
    issue: github('markedjs/marked/pull/4003'),
    summary: 'An unindented quote ends an ordered list, and the next numbered line starts a new list without needing a blank line.',
    checks: [
      quoteCount(
        'renders numbered steps with quoted notes',
        '1. Unpack the kit\n> Keep the receipt.\n2. Attach the legs\n> Do not overtighten.',
        2,
      ),
      quoteCount(
        'renders a later section of meeting decisions',
        '4) Approve the budget\n> Two members abstained.\n5) Book the venue\n> Deposit is refundable.',
        2,
      ),
    ],
    control: control(
      quoteCount(
        'renders numbered steps with an indented note',
        '1. Rinse the filter\n   > Use cold water.\n   > Avoid detergent.\n2. Refit the cover',
        2,
      ),
      1,
      'Consecutive quoted lines in the first item form one blockquote.',
    ),
  },
  {
    id: 'dollars',
    package: 'prettier',
    before: '3.9.8',
    after: '3.9.9',
    issue: github('prettier/prettier/pull/20140'),
    summary: 'Shell-style $VAR names in Markdown prose must not pair up as inline math, which freezes the text between them.',
    checks: [
      format(
        'formats instructions that name two scripts',
        '**Run $FOO** from   `code.sh`, then   *check*   `$BAR` from `tools.sh`.\n',
        '**Run $FOO** from `code.sh`, then _check_ `$BAR` from `tools.sh`.\n',
      ),
      format(
        'wraps a paragraph about environment settings',
        '**Set $CACHE** in   the *project* folder before running $BUILD for the nightly tests.\n',
        '**Set $CACHE** in the _project_\nfolder before running $BUILD for\nthe nightly tests.\n',
        { proseWrap: 'always', printWidth: 32 },
      ),
    ],
    control: control(
      format(
        'formats a sentence with a price',
        'The ticket costs *about*   $5 today.\n',
        'The ticket costs *about* $5 today.\n',
      ),
      'The ticket costs _about_ $5 today.\n',
      'The Markdown formatter writes emphasis with underscores.',
    ),
  },
];
