import { describe, expect, it } from 'vitest';

import { compareRecallAnswer } from './answer-diff';

describe('offline recall answer comparison', () => {
  it('skips blank and forgot answers while retaining reference units and misses', () => {
    for (const answer of ['', '   ', '【想不起来】']) {
      const result = compareRecallAnswer(answer, '记忆 {{c1::检索}} supports recall');
      expect(result.skipped).toBe(true);
      expect(result.coveragePct).toBe(0);
      expect(result.totalKeyUnits).toBeGreaterThan(0);
      expect(result.referenceSegments.map((segment) => segment.text).join('')).toBe('记忆 检索 supports recall');
      expect(result.missingKeywords.length).toBeGreaterThan(0);
      expect(result.summaryLabel).toBe('未作答或标记为想不起来，建议对照参考答案重新回忆。');
    }
  });

  it('matches mixed CJK bigrams and Latin code tokens without punctuation noise', () => {
    const result = compareRecallAnswer('检索增强 RAG v2', '检索增强生成（RAG）使用 v2.1');
    expect(result.skipped).toBe(false);
    expect(result.coveragePct).toBeGreaterThan(40);
    expect(result.referenceSegments.map((segment) => segment.text).join('')).toBe('检索增强生成（RAG）使用 v2.1');
    expect(result.referenceSegments.some((segment) => segment.matched && segment.text.includes('RAG'))).toBe(true);
    expect(result.missingKeywords).toContain('使用');
  });

  it('strips clozes from both inputs before comparing and preserves exact reference text', () => {
    const result = compareRecallAnswer('A {{c1::Paris}}', 'A {{c2::Paris::city}}');
    expect(result.referenceSegments.map((segment) => segment.text).join('')).toBe('A Paris');
    expect(result.coveragePct).toBe(100);
    expect(result.missingKeywords).toEqual([]);
  });

  it('round-trips every reference character and coalesces adjacent match states', () => {
    const reference = 'Go,检索增强；then RAG!';
    const result = compareRecallAnswer('检索增强 RAG', reference);
    expect(result.referenceSegments.map((segment) => segment.text).join('')).toBe(reference);
    for (let index = 1; index < result.referenceSegments.length; index += 1) {
      expect(result.referenceSegments[index].matched).not.toBe(result.referenceSegments[index - 1].matched);
    }
    expect(result.referenceSegments.find((segment) => segment.text.includes('RAG'))?.matched).toBe(true);
    expect(result.referenceSegments.find((segment) => segment.text.includes(','))?.matched).toBe(false);
  });

  it('ignores stopwords for scoring unless they are the only reference units', () => {
    const answer = compareRecallAnswer('the', 'the system');
    expect(answer.totalKeyUnits).toBe(1);
    expect(answer.missingKeywords).toEqual(['system']);

    const onlyStopwords = compareRecallAnswer('a the', 'a the');
    expect(onlyStopwords.totalKeyUnits).toBe(2);
    expect(onlyStopwords.coveragePct).toBe(100);
  });

  it('bounds both inputs to 4000 UTF-16 code units', () => {
    const reference = `${'x'.repeat(4000)}ignored`;
    const user = `${'x'.repeat(4000)}different`;
    const result = compareRecallAnswer(user, reference);
    expect(result.coveragePct).toBe(100);
    expect(result.referenceSegments.map((segment) => segment.text).join('')).toBe('x'.repeat(4000));
  });

  it('does not leave a lone surrogate when truncating a split emoji pair', () => {
    const result = compareRecallAnswer('', `${'x'.repeat(3999)}😀tail`);
    const text = result.referenceSegments.map((segment) => segment.text).join('');
    expect(text).toBe('x'.repeat(3999));
    expect(Array.from(text).every((char) => {
      const code = char.charCodeAt(0);
      return char.length === 2 || code < 0xd800 || code > 0xdfff;
    })).toBe(true);
  });

  it('returns zero coverage for a nonblank answer against an empty reference', () => {
    expect(compareRecallAnswer('answer', '').coveragePct).toBe(0);
  });
});
