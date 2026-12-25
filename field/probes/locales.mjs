import { createRequire } from 'node:module';

const require = createRequire(new URL('../deps/package.json', import.meta.url));

// Load the locale module from the same installed copy as the injected library.
function localeFor(id, lib, subpath) {
  const tag = ['before', 'after'].find((t) => lib === require(`${id}-${t}`));
  if (!tag) throw new Error(`Unrecognized library instance for "${id}"`);
  return require(`${id}-${tag}/locale/${subpath}`);
}

// Month index of a parsed date, or 'invalid' so the result stays primitive JSON.
const monthOf = (date) => (Number.isNaN(date.getTime()) ? 'invalid' : date.getMonth());

function parseChineseMonth(lib, text, pattern) {
  const { zhCN } = localeFor('chinese', lib, 'zh-CN');
  return monthOf(lib.parse(text, pattern, new Date(2024, 0, 15), { locale: zhCN }));
}

const ptLocale = (lib) => localeFor('portuguese', lib, 'pt').pt;

function formatIrish(lib, date, pattern) {
  return lib(date).locale(localeFor('irish', lib, 'ga')).format(pattern);
}

export const probes = [
  {
    id: 'chinese',
    package: 'date-fns',
    before: '4.2.1',
    after: '4.3.0',
    issue: 'https://github.com/date-fns/date-fns/pull/4194',
    summary: 'The zh-CN locale does not correctly parse two-digit months such as November and December with MMM.',
    checks: [
      {
        title: 'parses the Chinese month name for November',
        code: "parse('11月', 'MMM', new Date(2024, 0, 15), { locale: zhCN }).getMonth()",
        expected: 10,
        run(lib) {
          return parseChineseMonth(lib, '11月', 'MMM');
        },
      },
      {
        title: 'parses a full Chinese date in December',
        code: "parse('2024年12月05日', 'yyyy年MMMdd日', new Date(2024, 0, 15), { locale: zhCN }).getMonth()",
        expected: 11,
        run(lib) {
          return parseChineseMonth(lib, '2024年12月05日', 'yyyy年MMMdd日');
        },
      },
    ],
    control: {
      title: 'parses a full Chinese date in March',
      code: "parse('2024年三月8日', 'yyyy年MMMMd日', new Date(2024, 0, 15), { locale: zhCN }).getMonth()",
      expected: 3,
      correct: 2,
      run(lib) {
        return parseChineseMonth(lib, '2024年三月8日', 'yyyy年MMMMd日');
      },
      reason: 'getMonth() is zero-based, so March is 2, not 3.',
    },
  },
  {
    id: 'portuguese',
    package: 'date-fns',
    before: '4.2.1',
    after: '4.3.0',
    issue: 'https://github.com/date-fns/date-fns/pull/4195',
    summary: 'The Portugal Portuguese (pt) locale starts the week on Monday although it should start on Sunday.',
    checks: [
      {
        title: 'finds the start of the week for a Wednesday in Portuguese',
        code: "format(startOfWeek(new Date(2024, 4, 15), { locale: pt }), 'yyyy-MM-dd')",
        expected: '2024-05-12',
        run(lib) {
          return lib.format(lib.startOfWeek(new Date(2024, 4, 15), { locale: ptLocale(lib) }), 'yyyy-MM-dd');
        },
      },
      {
        title: 'keeps a Sunday as the start of its own week in Portuguese',
        code: 'startOfWeek(new Date(2024, 0, 7), { locale: pt }).getDate()',
        expected: 7,
        run(lib) {
          return lib.startOfWeek(new Date(2024, 0, 7), { locale: ptLocale(lib) }).getDate();
        },
      },
    ],
    control: {
      title: 'finds the end of the week for a Wednesday in Portuguese',
      code: "format(endOfWeek(new Date(2024, 8, 11), { locale: pt }), 'yyyy-MM-dd')",
      expected: '2024-09-15',
      correct: '2024-09-14',
      run(lib) {
        return lib.format(lib.endOfWeek(new Date(2024, 8, 11), { locale: ptLocale(lib) }), 'yyyy-MM-dd');
      },
      reason: 'With a Sunday week start the week ends on Saturday the 14th; the test assumes a Sunday week end.',
    },
  },
  {
    id: 'irish',
    package: 'dayjs',
    before: '1.11.14',
    after: '1.11.15',
    issue: 'https://github.com/iamkun/dayjs/pull/2861',
    summary: 'The Irish (ga) locale misspells some names, including Saturday and October.',
    checks: [
      {
        title: 'formats Saturday in Irish',
        code: "dayjs(new Date(2024, 2, 9)).locale(ga).format('dddd')",
        expected: 'Dé Sathairn',
        run(lib) {
          return formatIrish(lib, new Date(2024, 2, 9), 'dddd');
        },
      },
      {
        title: 'formats an October date in Irish',
        code: "dayjs(new Date(2024, 9, 16)).locale(ga).format('D MMMM YYYY')",
        expected: '16 Deireadh Fómhair 2024',
        run(lib) {
          return formatIrish(lib, new Date(2024, 9, 16), 'D MMMM YYYY');
        },
      },
    ],
    control: {
      title: 'formats a March date in Irish',
      code: "dayjs(new Date(2024, 2, 20)).locale(ga).format('D MMMM')",
      expected: '20 An Márta',
      correct: '20 Márta',
      run(lib) {
        return formatIrish(lib, new Date(2024, 2, 20), 'D MMMM');
      },
      reason: 'The locale month name is "Márta" without the article.',
    },
  },
  {
    id: 'hangul',
    package: 'string-width',
    before: '8.2.0',
    after: '8.2.1',
    issue: 'https://github.com/sindresorhus/string-width/releases/tag/v8.2.1',
    summary: 'Consecutive Hangul leading jamo are undercounted: each should contribute width 2.',
    checks: [
      {
        title: 'measures two identical Hangul consonants',
        code: "stringWidth('\\u1100\\u1100')",
        expected: 4,
        run(lib) {
          return lib.default('\u1100\u1100');
        },
      },
      {
        title: 'measures three Hangul consonants inside brackets',
        code: "stringWidth('[\\u1102\\u1103\\u1107]')",
        expected: 8,
        run(lib) {
          return lib.default('[\u1102\u1103\u1107]');
        },
      },
    ],
    control: {
      title: 'measures a two-syllable Korean word',
      code: "stringWidth('한글')",
      expected: 2,
      correct: 4,
      run(lib) {
        return lib.default('한글');
      },
      reason: 'Each precomposed Hangul syllable is wide (2 columns), so two syllables measure 4; the test counts characters.',
    },
  },
];
