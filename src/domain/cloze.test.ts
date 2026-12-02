import { describe, expect, it } from 'vitest';

import {
  extractClozeAnswers,
  hasCloze,
  parseClozeSegments,
  renderClozeMaskText,
  stripClozeToPlainAnswer,
} from './cloze';

describe('cloze helpers', () => {
  it('parses generic and Anki clozes with appearance order and hints', () => {
    const text = 'A {{first}} then {{c2::second::noun}}.';
    expect(parseClozeSegments(text)).toEqual([
      { type: 'text', value: 'A ' },
      { type: 'cloze', index: 1, answer: 'first', hint: null, raw: '{{first}}' },
      { type: 'text', value: ' then ' },
      { type: 'cloze', index: 2, answer: 'second', hint: 'noun', raw: '{{c2::second::noun}}' },
      { type: 'text', value: '.' },
    ]);
    expect(hasCloze(text)).toBe(true);
    expect(extractClozeAnswers(text)).toEqual(['first', 'second']);
    expect(stripClozeToPlainAnswer(text)).toBe('A first then second.');
  });

  it('masks without leaking answer strings and leaves empty or unclosed braces as text', () => {
    const text = 'Empty {{}} and {{c1::秘密答案::提示}} then {{open';
    const mask = renderClozeMaskText(text);
    expect(mask).toBe('Empty {{}} and [ ____（提示）] then {{open');
    expect(mask).not.toContain('秘密答案');
    expect(extractClozeAnswers(text)).toEqual(['秘密答案']);
    const answerEchoingHint = renderClozeMaskText('{{c1::HiddenAnswer::Hint: hiddenanswer}}');
    expect(answerEchoingHint).toBe('[ ____ ]');
    expect(answerEchoingHint.toLowerCase()).not.toContain('hiddenanswer');
  });

  it('handles large plain text in a single forward pass without inventing clozes', () => {
    const text = 'plain '.repeat(50_000);
    expect(hasCloze(text)).toBe(false);
    expect(stripClozeToPlainAnswer(text)).toBe(text);
  });
});
