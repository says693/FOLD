import { describe, expect, it } from 'vitest';

import { MAX_CSV_ROWS, looksLikeCsvCards, parseCsvCardItems, parseCsvRecords } from './csv-cards';

const MAX_BATCH_INPUT_CHARS = 500_000;

describe('parseCsvRecords', () => {
  it('parses BOM, empty fields, trailing delimiters, and all three row endings', () => {
    expect(parseCsvRecords('\uFEFFfront,back\r\none,two,\n,\rfinal,row')).toEqual({
      rows: [
        { line: 1, fields: ['front', 'back'] },
        { line: 2, fields: ['one', 'two', ''] },
        { line: 3, fields: ['', ''] },
        { line: 4, fields: ['final', 'row'] },
      ],
      errors: [],
      truncated: false,
    });
  });

  it('unescapes quoted commas and escaped quotes while preserving embedded newline bytes', () => {
    const text = '"why, exactly?","He said ""yes"".\r\nThen left.\nAnd returned.\rDone."\r\nnext,answer';
    expect(parseCsvRecords(text)).toEqual({
      rows: [
        { line: 1, fields: ['why, exactly?', 'He said "yes".\r\nThen left.\nAnd returned.\rDone.'] },
        { line: 5, fields: ['next', 'answer'] },
      ],
      errors: [],
      truncated: false,
    });
  });

  it('allows whitespace before quoted fields without retaining stray quotes', () => {
    expect(parseCsvRecords('"GET, POST" , "请求方法"').rows).toEqual([
      { line: 1, fields: ['GET, POST ', '请求方法'] },
    ]);
  });

  it('emits quoted empty fields but no phantom record after a terminal newline', () => {
    expect(parseCsvRecords('').rows).toEqual([]);
    expect(parseCsvRecords('\uFEFF').rows).toEqual([]);
    expect(parseCsvRecords('""').rows).toEqual([{ line: 1, fields: [''] }]);
    expect(parseCsvRecords('"",""\n').rows).toEqual([{ line: 1, fields: ['', ''] }]);
    expect(parseCsvRecords('\n').rows).toEqual([{ line: 1, fields: [''] }]);
  });

  it('reports an unclosed quoted record at its starting physical line and keeps previous rows', () => {
    expect(parseCsvRecords('\r\nq,a\r\n"broken\r\nstill broken')).toEqual({
      rows: [{ line: 1, fields: [''] }, { line: 2, fields: ['q', 'a'] }],
      errors: [{ line: 3, reason: 'CSV 引号未闭合' }],
      truncated: false,
    });
  });

  it('handles escaped quotes at the end of a field and detects a missing final closing quote', () => {
    expect(parseCsvRecords('q,"""quoted"""').rows).toEqual([{ line: 1, fields: ['q', '"quoted"'] }]);
    expect(parseCsvRecords('q,"""quoted""').errors).toEqual([{ line: 1, reason: 'CSV 引号未闭合' }]);
  });

  it('truncates without leaving half of a UTF-16 surrogate pair', () => {
    expect(parseCsvRecords('q,🧠tail', 3)).toEqual({
      rows: [{ line: 1, fields: ['q', ''] }], errors: [], truncated: true,
    });
    expect(parseCsvRecords('q,🧠tail', 4).rows[0].fields).toEqual(['q', '🧠']);
    expect(parseCsvRecords('q,a', 3).truncated).toBe(false);
    expect(parseCsvRecords('"🧠",answer', 2)).toEqual({
      rows: [], errors: [{ line: 1, reason: 'CSV 引号未闭合' }], truncated: true,
    });
  });

  it('normalizes nonpositive limits and enforces the default input cap', () => {
    expect(parseCsvRecords('q,a', 0).rows).toEqual([{ line: 1, fields: ['q'] }]);
    expect(parseCsvRecords('q,a', -5).truncated).toBe(true);
    expect(parseCsvRecords('q,a', 1.9).rows).toEqual([{ line: 1, fields: ['q'] }]);
    expect(parseCsvRecords('q,a', Number.NaN).truncated).toBe(false);
    expect(parseCsvRecords(`q,${'a'.repeat(MAX_BATCH_INPUT_CHARS)}`).truncated).toBe(true);
  });

  it('caps complete records at 2000 and distinguishes exact capacity from overflow', () => {
    expect(MAX_CSV_ROWS).toBe(2000);
    const rows = Array.from({ length: MAX_CSV_ROWS }, (_, index) => `q${index},a`);
    const exact = parseCsvRecords(rows.join('\n'));
    expect(exact.rows).toHaveLength(MAX_CSV_ROWS);
    expect(exact.truncated).toBe(false);
    expect(parseCsvRecords(`${rows.join('\n')}\n`).truncated).toBe(false);
    const overflow = parseCsvRecords(`${rows.join('\n')}\n"more\nquestion",answer`);
    expect(overflow.rows).toHaveLength(MAX_CSV_ROWS);
    expect(overflow.rows.at(-1)).toEqual({ line: MAX_CSV_ROWS, fields: [`q${MAX_CSV_ROWS - 1}`, 'a'] });
    expect(overflow.truncated).toBe(true);
    expect(overflow.errors).toEqual([]);
  });
});

describe('looksLikeCsvCards', () => {
  it.each(['', '   \n', 'foo, bar', 'plain prose', 'one,two\nplain prose', '"foo, bar"', '"unclosed, row'])('does not claim ambiguous or invalid input %j', (text) => {
    expect(looksLikeCsvCards(text)).toBe(false);
  });

  it.each([
    'q1,a1\nq2,a2', 'question,answer', '\uFEFFFront,Back\n',
    '\n概念,问题\n', '"why, exactly?",because', '"q\ttext",a\nnext,answer',
  ])('recognizes CSV cards %j', (text) => {
    expect(looksLikeCsvCards(text)).toBe(true);
  });

  it.each([
    'Q: question,detail\nA: answer,detail', '问: 问题,补充\n答: 答案,补充',
    'q1,a1\n\tA：answer,detail', '## Topic,detail\nquestion,answer',
    'front\tback\nq,a', 'question,answer\nq,a\tmore',
    '"quoted ""text""",a\nnext,answer\tmore',
  ])('defers QA, Markdown, and unquoted TSV input %j', (text) => {
    expect(looksLikeCsvCards(text)).toBe(false);
  });

  it('does not detect rows beyond the bounded prefix or split its final surrogate pair', () => {
    expect(looksLikeCsvCards(`${'x'.repeat(8000)}\nq1,a1\nq2,a2`)).toBe(false);
    expect(looksLikeCsvCards(`question,answer\n${'x'.repeat(7983)}🧠`)).toBe(true);
  });
});

describe('parseCsvCardItems', () => {
  it('maps reordered case-insensitive headers and normalizes mixed tag separators', () => {
    expect(parseCsvCardItems('\uFEFF\r\n TAGS , Answer , Concept , Question \r\n"#one two，three;four；five/six,one", A , C , Q ')).toEqual({
      items: [{ conceptName: 'C', question: 'Q', answer: 'A', tags: ['one', 'two', 'three', 'four', 'five', 'six'] }],
      skipped: [],
      truncated: false,
    });
  });

  it.each([
    ['front,back', 'front', 'back'], ['term,definition', 'term', 'definition'], ['q,a', 'q', 'a'],
    ['问题,答案', '问题', '答案'], ['题目,释义', '题目', '释义'],
  ])('recognizes header aliases %s', (header) => {
    expect(parseCsvCardItems(`${header}\nQuestion?,Answer`).items)
      .toEqual([{ conceptName: 'Question', question: 'Question?', answer: 'Answer' }]);
  });

  it.each(['concept', 'title', 'topic', '概念', '标题'])('recognizes concept header %s', (concept) => {
    expect(parseCsvCardItems(`${concept},question,answer\nNamed,Q,A`).items)
      .toEqual([{ conceptName: 'Named', question: 'Q', answer: 'A' }]);
  });

  it.each(['tags', 'tag', '标签'])('recognizes tags header %s', (tag) => {
    expect(parseCsvCardItems(`question,answer,${tag}\nQ,A,#label`).items[0].tags).toEqual(['label']);
  });

  it('requires two keyword columns and a question or answer before skipping a header', () => {
    expect(parseCsvCardItems('question,explanation\nnext,answer').items).toHaveLength(2);
    expect(parseCsvCardItems('concept,tags\nnext,answer').items).toHaveLength(2);
    expect(parseCsvCardItems('title,question\nNamed,Q').skipped).toEqual([{ line: 2, reason: '缺少题目或答案' }]);
    expect(parseCsvCardItems('tags,answer\nlabel,A').skipped).toEqual([{ line: 2, reason: '缺少题目或答案' }]);
  });

  it('maps headerless two, three, and four-plus column records independently', () => {
    expect(parseCsvCardItems(' Q? , A \nQ2,A2,tag\nConcept,Q3,A3,other,ignored').items).toEqual([
      { conceptName: 'Q', question: 'Q?', answer: 'A' },
      { conceptName: 'Q2', question: 'Q2', answer: 'A2', tags: ['tag'] },
      { conceptName: 'Concept', question: 'Q3', answer: 'A3', tags: ['other'] },
    ]);
  });

  it('ignores blank rows and keeps physical skipped line numbers after embedded newlines', () => {
    const result = parseCsvCardItems('\nquestion,answer\r\n"long\nquestion",ok\r\n,missing\n" "," "\nmissing,\n"unclosed\nstill');
    expect(result.items).toEqual([{ conceptName: 'long question', question: 'long\nquestion', answer: 'ok' }]);
    expect(result.skipped).toEqual([
      { line: 5, reason: '缺少题目或答案' },
      { line: 7, reason: '缺少题目或答案' },
      { line: 8, reason: 'CSV 引号未闭合' },
    ]);
  });

  it('derives concise concepts without breaking surrogate pairs and falls back for punctuation', () => {
    const question = `  ${'🧠'.repeat(50)}?!  `;
    const result = parseCsvCardItems(`question,answer,concept\n"${question}",A,\n" spaced   words?! ",B,\n??,C,`);
    expect(result.items.map((item) => item.conceptName)).toEqual(['🧠'.repeat(48), 'spaced words', '未命名概念']);
  });

  it('uses shared tag count and code-point limits and omits empty tags', () => {
    const result = parseCsvCardItems(`Q1,A1,"${'🧠'.repeat(26)} #a a b c d e f g h"\nQ2,A2,`);
    expect(result.items[0].tags).toEqual(['🧠'.repeat(24), 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(result.items[1]).not.toHaveProperty('tags');
  });

  it('propagates row-limit truncation without emitting additional cards', () => {
    const text = Array.from({ length: MAX_CSV_ROWS + 1 }, (_, index) => `q${index},a`).join('\n');
    const result = parseCsvCardItems(text);
    expect(result.items).toHaveLength(MAX_CSV_ROWS);
    expect(result.truncated).toBe(true);
    expect(result.skipped).toEqual([]);
  });
});
