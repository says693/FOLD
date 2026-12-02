import { describe, expect, it } from 'vitest';

import {
  buildPrintableStudySheetHtml,
  escapePrintHtml,
  type PrintSheetCard,
  type PrintSheetMode,
} from './print-sheet';

const card: PrintSheetCard = {
  conceptName: '法国首都', question: '法国的首都是哪里？', answer: '巴黎',
  tags: ['地理', '首都'], sourceTitle: '地理教材', mistakeNote: '不要与其他首都混淆。',
};
const generatedAt = '2026-12-03T00:00:00.000Z';

function build(cards: PrintSheetCard[] = [card], mode: PrintSheetMode = 'study'): string {
  return buildPrintableStudySheetHtml(cards, { title: '复习练习', mode, generatedAt });
}

function splitQuiz(html: string): [string, string] {
  const boundary = html.indexOf('<section class="answer-key">');
  expect(boundary).toBeGreaterThan(0);
  return [html.slice(0, boundary), html.slice(boundary)];
}

describe('escapePrintHtml', () => {
  it('escapes all five HTML metacharacters including ampersands first', () => {
    expect(escapePrintHtml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapePrintHtml('&lt;')).toBe('&amp;lt;');
    expect(escapePrintHtml('中文 😀')).toBe('中文 😀');
  });
});

describe('buildPrintableStudySheetHtml', () => {
  it('builds a complete offline A4 HTML5 document with print styles', () => {
    const html = build();
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('@page { size: A4;');
    expect(html).toContain('@media print');
    expect(html).toContain('<style>');
    expect(html).toContain('</html>');
    expect(html).not.toMatch(/<script\b|<link\b|<iframe\b|<img\b|@import|url\(|https?:\/\//i);
    expect(html).toContain(generatedAt);
  });

  it('shows study answers, concepts, and mistake notes with optional metadata', () => {
    const html = buildPrintableStudySheetHtml([card], {
      title: '复习练习', mode: 'study', generatedAt, includeTags: true, includeSource: true,
    });
    for (const text of ['法国首都', '法国的首都是哪里？', '巴黎', '地理 · 首都', '地理教材', card.mistakeNote!]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('<section class="answer-key">');
  });

  it('omits disabled or absent optional metadata', () => {
    const html = build();
    expect(html).not.toContain('标签：');
    expect(html).not.toContain('来源：');
    const sparse = build([{ conceptName: '概念', question: '问题', answer: '答案', tags: [] }]);
    expect(sparse).not.toContain('易错点：');
    expect(sparse).not.toContain('undefined');
    expect(sparse).not.toContain('null');
  });

  it('reveals both cloze formats as clean underlined answers without Anki markers', () => {
    const html = build([{
      conceptName: '首都', question: '{{c1::Paris::capital}} / {{Rome}}', answer: '{{Paris}} 与 {{c2::Rome}}',
    }]);
    expect(html).toContain('<span class="cloze-reveal">Paris</span>');
    expect(html).toContain('<span class="cloze-reveal">Rome</span>');
    expect(html).toContain('Paris 与 Rome');
    expect(html).not.toContain('{{');
    expect(html).not.toContain('capital');
  });

  it.each(['study', 'quiz_blank'] as const)('escapes XSS in every rendered field in %s mode', (mode) => {
    const payload = '<script>alert("x" & \'y\')</script>';
    const html = buildPrintableStudySheetHtml([{
      conceptName: payload, question: `问题 ${payload} {{c1::${payload}}}`,
      answer: payload, tags: [payload], sourceTitle: payload, mistakeNote: payload,
    }], {
      title: payload, generatedAt: payload, mode, includeTags: true, includeSource: true,
    });
    expect(html).not.toContain(payload);
    expect(html).not.toMatch(/<script\b/);
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;');
    if (mode === 'study') {
      expect(html).toContain('<span class="cloze-reveal">&lt;script&gt;');
    }
  });

  it.each(['sk-abcdef1234567890', 'Bearer abcdef1234567890', 'api_key=abcdef1234567890'])(
    'redacts credentials across all user text before HTML escaping: %s', (secret) => {
      for (const mode of ['study', 'quiz_blank'] as const) {
        const html = buildPrintableStudySheetHtml([{
          conceptName: secret, question: `问题 ${secret}`, answer: secret,
          tags: [secret], sourceTitle: secret, mistakeNote: secret,
        }], {
          title: secret, generatedAt: secret, mode, includeTags: true, includeSource: true,
        });
        expect(html).not.toContain('abcdef1234567890');
        expect(html).toContain('[密钥已隐藏]');
        expect(html).not.toContain(secret);
      }
    },
  );

  it('redacts credentials inside revealed clozes and reference answers', () => {
    const cards = [{
      conceptName: '凭据', question: '不要公开 {{c1::sk-abcdef1234567890::密钥}}',
      answer: 'Bearer abcdef1234567890',
    }];
    expect(build(cards)).not.toContain('abcdef1234567890');
    expect(build(cards, 'quiz_blank')).not.toContain('abcdef1234567890');
  });

  it('redacts credentials assembled across cloze boundaries', () => {
    for (const question of ['Bearer {{abcdef1234567890}}', 'sk-{{abcdef1234567890}}']) {
      const html = build([{ conceptName: '凭据', question, answer: '请妥善保管。' }]);
      expect(html).not.toContain('abcdef1234567890');
      expect(html).toContain('[密钥已隐藏]');
    }
  });

  it('keeps A13 quiz pages free of answers, cloze answers, and mistake notes', () => {
    const cards = [
      { conceptName: 'CONCEPT_ANSWER', question: '法国首都在哪里？', answer: 'Paris',
        tags: ['TAG_ANSWER'], sourceTitle: 'SOURCE_ANSWER', mistakeNote: 'MISTAKE_NOTE' },
      { conceptName: '第二个概念', question: '{{c1::Rome::capital}} / {{Tokyo}}', answer: 'REFERENCE_ANSWER' },
    ];
    const [questions, key] = splitQuiz(buildPrintableStudySheetHtml(cards, {
      title: '盲测试卷', mode: 'quiz_blank', generatedAt, includeTags: true, includeSource: true,
    }));
    for (const secret of ['Paris', 'Rome', 'Tokyo', 'REFERENCE_ANSWER', 'MISTAKE_NOTE',
      'CONCEPT_ANSWER', 'TAG_ANSWER', 'SOURCE_ANSWER']) {
      expect(questions).not.toContain(secret);
      expect(key).toContain(secret);
    }
    expect(questions).toContain('[ ____（capital）] / [ ____ ]');
    expect(questions).toContain('class="writing-lines"');
    expect(questions).toContain('第 1 题');
    expect(questions).toContain('第 2 题');
    expect(key).toContain('1. CONCEPT_ANSWER');
    expect(key).toContain('2. 第二个概念');
    expect(questions).not.toContain('class="answer"');
    expect(questions).not.toContain('{{');
    expect(questions).toContain('.answer-key { page-break-before: always; break-before: page; }');
  });

  it.each([
    '{{c1::HiddenAnswer::Hint: HIDDENANSWER}}',
    '{{c1::HiddenAnswer::unfinished hint',
    '{{HiddenAnswer',
  ])('keeps answer-echoing hints and unfinished clozes off quiz pages: %s', (question) => {
    const [questions, key] = splitQuiz(build([{
      conceptName: '概念', question, answer: 'REFERENCE_ANSWER', mistakeNote: 'MISTAKE_NOTE',
    }], 'quiz_blank'));
    expect(questions.toLowerCase()).not.toContain('hiddenanswer');
    expect(questions).not.toContain('unfinished hint');
    expect(questions).not.toContain('REFERENCE_ANSWER');
    expect(questions).not.toContain('MISTAKE_NOTE');
    expect(questions).toContain('[ ____ ]');
    expect(key).toContain('HiddenAnswer');
  });

  it.each([
    [undefined, 200], [999, 500], [0, 1], [-20, 1], [2.9, 2],
    [Number.NaN, 200], [Number.POSITIVE_INFINITY, 500], [Number.NEGATIVE_INFINITY, 1],
  ])('clamps maxCards=%s to %s without changing input order', (maxCards, expected) => {
    const cards = Array.from({ length: 505 }, (_, index) => ({
      conceptName: `概念-${index}`, question: `问题-${index}`, answer: `答案-${index}`,
    }));
    const before = structuredClone(cards);
    for (const mode of ['study', 'quiz_blank'] as const) {
      const html = buildPrintableStudySheetHtml(cards, { title: '上限', mode, maxCards, generatedAt });
      const questionClass = mode === 'study' ? 'study-card' : 'quiz-card';
      expect(html.match(new RegExp(`class="${questionClass}"`, 'g'))).toHaveLength(expected);
      expect(html).toContain(`问题-${expected - 1}`);
      expect(html).not.toContain(`问题-${expected}`);
      if (mode === 'quiz_blank') expect(html.match(/class="key-card"/g)).toHaveLength(expected);
    }
    expect(cards).toEqual(before);
  });

  it('accepts empty inputs and produces a timestamp when one is not supplied', () => {
    expect(build([])).toContain('0 张卡片');
    const [questions, key] = splitQuiz(build([], 'quiz_blank'));
    expect(questions).not.toContain('class="quiz-card"');
    expect(key).not.toContain('class="key-card"');
    expect(buildPrintableStudySheetHtml([], { title: '空学习单', mode: 'study' }))
      .toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});
