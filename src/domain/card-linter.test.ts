import { describe, expect, it } from 'vitest';

import { lintCardDraft, summarizeDeckHealth } from './card-linter';

describe('lintCardDraft', () => {
  it('accepts a concise recall card without changing its input', () => {
    const input = Object.freeze({ question: '法国的首都是哪里？', answer: '巴黎' });
    expect(lintCardDraft(input)).toEqual([]);
    expect(input).toEqual({ question: '法国的首都是哪里？', answer: '巴黎' });
  });

  it.each(['{{', '前缀 {{答案', '{{closed}} then {{open', '{{outer {{inner}}', '}} {{open'])(
    'warns about an unmatched opener: %s', (question) => {
      expect(lintCardDraft({ question, answer: '解释' }))
        .toContainEqual(expect.objectContaining({ code: 'unclosed_cloze', severity: 'warn' }));
    },
  );

  it.each(['{{closed}}', '{{one}} and {{two}}', '普通 { 括号 }', '}} {{closed}}'])(
    'does not invent an unclosed opener: %s', (question) => {
      expect(lintCardDraft({ question, answer: '解释' }).map((issue) => issue.code))
        .not.toContain('unclosed_cloze');
    },
  );

  it('warns once when any closed cloze hint echoes its answer', () => {
    const issues = lintCardDraft({
      question: '{{c1::Paris::Hint: PARIS}} and {{c2::Rome::rome}}', answer: '首都',
    });
    expect(issues.filter((issue) => issue.code === 'cloze_hint_leaks_answer'))
      .toEqual([expect.objectContaining({ severity: 'warn' })]);
  });

  it('warns when cloze hints reveal answers from other blanks', () => {
    const issues = lintCardDraft({
      question: '{{c1::Paris::France}} {{c2::France::Paris}}', answer: '首都与国家',
    });
    expect(issues).toEqual([
      expect.objectContaining({ code: 'cloze_hint_leaks_answer', severity: 'warn' }),
    ]);
  });

  it('accepts safe or absent hints and leaves unfinished hints to the bracket warning', () => {
    expect(lintCardDraft({ question: '{{c1::Paris::capital}} and {{Rome}}', answer: '首都' }))
      .toEqual([]);
    expect(lintCardDraft({ question: '{{c1::Paris::Paris', answer: '首都' }).map((issue) => issue.code))
      .toEqual(['unclosed_cloze']);
  });

  it('rejects a non-empty whitespace hint that fails the shared safety helper', () => {
    expect(lintCardDraft({ question: '{{c1::Paris::   }}', answer: '首都' }).map((issue) => issue.code))
      .toContain('cloze_hint_leaks_answer');
  });

  it('finds answers after removing punctuation, spacing, and case differences', () => {
    expect(lintCardDraft({ question: 'Is the capital NEW — York?', answer: ' new, YORK ' }))
      .toContainEqual(expect.objectContaining({ code: 'answer_in_question', severity: 'warn' }));
    expect(lintCardDraft({ question: '这里写着春夏秋冬。', answer: '春、夏、秋、冬' }).map((issue) => issue.code))
      .toContain('answer_in_question');
  });

  it('requires four normalized code points and skips cloze questions', () => {
    expect(lintCardDraft({ question: 'An abc example', answer: 'a b c' })).toEqual([]);
    expect(lintCardDraft({ question: '😀😃😄', answer: '😀😃😄' })).toEqual([]);
    expect(lintCardDraft({ question: '😀😃😄😁', answer: '😀😃😄😁' }).map((issue) => issue.code))
      .toContain('answer_in_question');
    expect(lintCardDraft({ question: 'Paris: {{c1::Paris}}', answer: 'Paris' })).toEqual([]);
    expect(lintCardDraft({ question: '{{unfinished Paris', answer: 'Paris' }).map((issue) => issue.code))
      .not.toContain('answer_in_question');
  });

  it('uses strict question and answer length thresholds measured in code points', () => {
    expect(lintCardDraft({ question: '😀'.repeat(160), answer: '🐈'.repeat(260) })).toEqual([]);
    const issues = lintCardDraft({ question: '😀'.repeat(161), answer: '🐈'.repeat(261) });
    expect(issues).toEqual([
      expect.objectContaining({ code: 'question_too_long', severity: 'info' }),
      expect.objectContaining({ code: 'answer_too_long', severity: 'info' }),
    ]);
    expect(issues[1].suggestion).toMatch(/拆|挖空/);
  });

  it('counts both forms of question marks only outside cloze syntax', () => {
    expect(lintCardDraft({ question: '为什么？怎么做?', answer: '解释' }).map((issue) => issue.code))
      .toContain('multi_part_question');
    expect(lintCardDraft({ question: '为什么？{{c1::答案?？::提示?}}', answer: '解释' })).toEqual([]);
    expect(lintCardDraft({ question: '为什么？{{unfinished?？', answer: '解释' }).map((issue) => issue.code))
      .toEqual(['unclosed_cloze']);
  });

  it.each(['是', '否', '对', '错', ' YES ', 'No', 'TRUE', ' false\n'])(
    'suggests an explanation for a bare binary answer: %s', (answer) => {
      expect(lintCardDraft({ question: '判断下列结论。', answer }))
        .toEqual([expect.objectContaining({ code: 'yes_no_answer', severity: 'info' })]);
    },
  );

  it.each(['是，因为有证据。', 'Yes, because it is supported.', 'not true', 'nope', '对。'])(
    'does not classify other answers as bare binary words: %s', (answer) => {
      expect(lintCardDraft({ question: '给出结论及理由。', answer }).map((issue) => issue.code))
        .not.toContain('yes_no_answer');
    },
  );

  it('supplies a useful message and suggestion for every reported issue', () => {
    const issues = lintCardDraft({
      question: `${'背景'.repeat(85)}？{{c1::Paris::Paris}}？{{open`, answer: '解释'.repeat(140),
    });
    for (const issue of issues) {
      expect(issue.message.trim().length).toBeGreaterThan(0);
      expect(issue.suggestion.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('summarizeDeckHealth', () => {
  it('returns zero counts and no top issue for an empty or entirely clean deck', () => {
    expect(summarizeDeckHealth([])).toEqual({
      totalCards: 0, cleanCards: 0, warnCards: 0, topIssueCode: null,
    });
    expect(summarizeDeckHealth([{ question: '法国首都？', answer: '巴黎' }])).toEqual({
      totalCards: 1, cleanCards: 1, warnCards: 0, topIssueCode: null,
    });
  });

  it('counts clean and warning cards separately from info-only cards', () => {
    expect(summarizeDeckHealth([
      { question: '法国首都？', answer: '巴黎' },
      { question: '判断结论。', answer: '是' },
      { question: '{{c1::Paris::Paris}} {{unfinished', answer: '解释' },
      { question: '{{unfinished', answer: '解释' },
    ])).toEqual({ totalCards: 4, cleanCards: 1, warnCards: 2, topIssueCode: 'unclosed_cloze' });
  });

  it('counts each issue once per card and breaks ties in declaration order', () => {
    const cards = [
      { question: '判断结论。', answer: '是' },
      { question: '{{c1::Paris::Paris}} {{c2::Rome::Rome}}', answer: '解释' },
    ];
    expect(summarizeDeckHealth(cards).topIssueCode).toBe('cloze_hint_leaks_answer');
    expect(summarizeDeckHealth([...cards].reverse()).topIssueCode).toBe('cloze_hint_leaks_answer');
    expect(summarizeDeckHealth([...cards, cards[0]]).topIssueCode).toBe('yes_no_answer');
  });
});
