import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ClozeText } from '../components/ClozeText';
import { prepareSpeechText } from '../lib/speech';

import {
  extractClozeAnswers,
  hasCloze,
  isSafeClozeHint,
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

  it('masks answers and unfinished clozes while leaving closed empty braces as text', () => {
    const text = 'Empty {{}} and {{c1::秘密答案::提示}} then {{open';
    const mask = renderClozeMaskText(text);
    expect(mask).toBe('Empty {{}} and [ ____（提示）] then [ ____ ]');
    expect(mask).not.toContain('秘密答案');
    expect(extractClozeAnswers(text)).toEqual(['秘密答案', 'open']);
    const answerEchoingHint = renderClozeMaskText('{{c1::HiddenAnswer::Hint: hiddenanswer}}');
    expect(answerEchoingHint).toBe('[ ____ ]');
    expect(answerEchoingHint.toLowerCase()).not.toContain('hiddenanswer');
  });

  it.each([
    '{{c1::Paris::Paris}}',
    '{{c1::Paris::Hint: PARIS}}',
    '{{c1:: Paris :: p A r i s }}',
    '{{c1::New York::new\t YORK}}',
  ])('suppresses answer-echoing hints in both text and pre-reveal markup: %s', (text) => {
    expect(renderClozeMaskText(text)).toBe('[ ____ ]');
    const markup = renderToStaticMarkup(createElement(ClozeText, { text, revealed: false }));
    expect(markup).toContain('>[ ____ ]</span>');
    expect(markup).not.toMatch(/paris|new|york/i);
  });

  it('suppresses hints that reveal another cloze answer across the question', () => {
    const text = '{{c1::Paris::France}} {{c2::France::Paris}}';
    expect(renderClozeMaskText(text)).toBe('[ ____ ] [ ____ ]');
    const markup = renderToStaticMarkup(createElement(ClozeText, { text, revealed: false }));
    expect(markup.match(/>\[ ____ \]<\/span>/g)).toHaveLength(2);
    expect(markup).not.toMatch(/paris|france/i);
    expect(prepareSpeechText(text, { clozeMasked: true })).toBe('空格 空格');
    const revealed = renderToStaticMarkup(createElement(ClozeText, { text, revealed: true }));
    expect(revealed).toContain('Paris');
    expect(revealed).toContain('France');
  });

  it('allows useful hints but rejects missing or empty hints and answers', () => {
    expect(isSafeClozeHint('capital', 'Paris')).toBe(true);
    expect(isSafeClozeHint('capital', ['Paris', 'France'] as const)).toBe(true);
    expect(isSafeClozeHint('country: f R a n c e', ['Paris', 'France'])).toBe(false);
    expect(isSafeClozeHint('capital', [])).toBe(false);
    expect(isSafeClozeHint(undefined, 'Paris')).toBe(false);
    expect(isSafeClozeHint('  ', 'Paris')).toBe(false);
    expect(isSafeClozeHint('capital', '  ')).toBe(false);
    expect(renderClozeMaskText('{{c1::Paris::capital}}')).toBe('[ ____（capital）]');
    expect(renderToStaticMarkup(createElement(ClozeText, { text: '{{c1::Paris::Paris}}', revealed: true })))
      .toContain('Paris');
  });

  it.each([
    ['{{c1::answer', 'answer', '[ ____ ]', 1],
    ['prefix {{secret', 'secret', 'prefix [ ____ ]', 1],
    ['{{c2::answer::unfinished hint', 'answer', '[ ____ ]', 2],
    ['{{secret::unfinished hint', 'secret', '[ ____ ]', 1],
    ['{{c3::', '', '[ ____ ]', 3],
    ['{{c1::::unfinished hint', '', '[ ____ ]', 1],
    ['{{', '', '[ ____ ]', 1],
  ])('fails closed for an unmatched opening: %s', (text, answer, mask, index) => {
    expect(hasCloze(text)).toBe(true);
    expect(extractClozeAnswers(text)).toEqual([answer]);
    expect(parseClozeSegments(text).at(-1)).toMatchObject({ type: 'cloze', answer, hint: undefined, index });
    expect(renderClozeMaskText(text)).toBe(mask);
    expect(prepareSpeechText(text, { clozeMasked: true })).toBe(text.startsWith('prefix ') ? 'prefix 空格' : '空格');
    const markup = renderToStaticMarkup(createElement(ClozeText, { text, revealed: false }));
    expect(markup).toContain('>[ ____ ]</span>');
    expect(markup).not.toContain('{{');
    if (answer) expect(markup).not.toContain(answer);
  });

  it('preserves ordinary single braces and closed clozes', () => {
    expect(hasCloze('text { single')).toBe(false);
    expect(renderClozeMaskText('text { single')).toBe('text { single');
    expect(renderClozeMaskText('before {{c2::answer::noun}} after')).toBe('before [ ____（noun）] after');
  });

  it('handles large plain text in a single forward pass without inventing clozes', () => {
    const text = 'plain '.repeat(50_000);
    expect(hasCloze(text)).toBe(false);
    expect(stripClozeToPlainAnswer(text)).toBe(text);
  });
});
