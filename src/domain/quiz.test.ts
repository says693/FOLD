import { describe, expect, it } from 'vitest';
import { buildMultipleChoiceQuestion, extractQuizAnswerLabel } from './quiz';
import type { PracticeCardItem } from './types';

function card(
  cardId: string,
  question: string,
  answer: string,
  extra: Partial<PracticeCardItem> = {},
): PracticeCardItem {
  return {
    cardId,
    conceptId: `concept-${cardId}`,
    conceptName: `Concept ${cardId}`,
    question,
    answer,
    evidenceExcerpt: '',
    sourceTitle: null,
    sourceId: null,
    lapses: 0,
    state: 'new',
    dueOn: null,
    ...extra,
  };
}

describe('extractQuizAnswerLabel', () => {
  it('joins multiple cloze answers and clamps by Unicode code point', () => {
    const label = extractQuizAnswerLabel({
      question: '{{c1::first}} + {{c2::second}}',
      answer: 'unused',
    });
    expect(label).toBe('first / second');

    const emojiAnswer = '😀'.repeat(145);
    const clamped = extractQuizAnswerLabel({
      question: `{{c1::${emojiAnswer}}}`,
      answer: 'unused',
    });
    expect(Array.from(clamped)).toHaveLength(140);
    expect(clamped).toBe('😀'.repeat(140));
  });

  it('collapses plain answer whitespace and adds an ellipsis when clamped', () => {
    expect(extractQuizAnswerLabel({
      question: 'A plain question',
      answer: '  a\n  concise\tanswer  ',
    })).toBe('a concise answer');

    const clamped = extractQuizAnswerLabel({
      question: 'A plain question',
      answer: 'x'.repeat(145),
    });
    expect(Array.from(clamped)).toHaveLength(140);
    expect(clamped).toBe(`${'x'.repeat(139)}…`);
  });
});

describe('buildMultipleChoiceQuestion', () => {
  it('returns null when fewer than three unique distractor answers are available', () => {
    const target = card('target', 'Question?', 'Correct');
    expect(buildMultipleChoiceQuestion(target, [
      target,
      card('other-1', 'Other 1?', 'First'),
      card('other-2', 'Other 2?', 'Second'),
    ])).toBeNull();
  });

  it('masks cloze answers in the prompt', () => {
    const target = card('target', 'The capital is {{c1::Paris}}.', 'Paris');
    const question = buildMultipleChoiceQuestion(target, [
      target,
      card('d1', 'Q1?', 'London'),
      card('d2', 'Q2?', 'Rome'),
      card('d3', 'Q3?', 'Tokyo'),
    ], 10);

    expect(question).not.toBeNull();
    expect(question?.promptText).not.toContain('Paris');
    expect(question?.promptText).toBe('The capital is [ ____ ].');
  });

  it('ranks shared-tag distractors above unrelated candidates', () => {
    const target = card('target', 'Question?', 'Correct', { tags: ['biology'] });
    const question = buildMultipleChoiceQuestion(target, [
      target,
      card('tagged-1', 'Q1?', 'Related one', { tags: ['biology'] }),
      card('tagged-2', 'Q2?', 'Related two', { tags: ['biology'] }),
      card('tagged-3', 'Q3?', 'Related three', { tags: ['biology'] }),
      card('unrelated', 'Q4?', 'Unrelated'),
    ], 25);

    expect(question).not.toBeNull();
    expect(question?.choices.map((choice) => choice.text)).toEqual(expect.arrayContaining([
      'Correct', 'Related one', 'Related two', 'Related three',
    ]));
    expect(question?.choices.map((choice) => choice.text)).not.toContain('Unrelated');
  });

  it('produces deterministic choice ordering for a fixed seed', () => {
    const target = card('target', 'Question?', 'Correct');
    const pool = [
      target,
      card('d1', 'Q1?', 'One'),
      card('d2', 'Q2?', 'Two'),
      card('d3', 'Q3?', 'Three'),
    ];
    const first = buildMultipleChoiceQuestion(target, pool, 1234);
    const second = buildMultipleChoiceQuestion(target, pool, 1234);

    expect(first).toEqual(second);
    expect(first?.choices.map((choice) => choice.id)).toEqual([
      'choice-0', 'choice-1', 'choice-2', 'choice-3',
    ]);
    expect(first?.choices.filter((choice) => choice.isCorrect)).toHaveLength(1);
    expect(first?.choices.find((choice) => choice.isCorrect)?.id).toBe(first?.correctChoiceId);
  });

  it('filters duplicate normalized answers before selecting distractors', () => {
    const target = card('target', 'Question?', 'Correct');
    const question = buildMultipleChoiceQuestion(target, [
      target,
      card('d1', 'Q1?', 'Alpha'),
      card('d2', 'Q2?', 'Beta'),
      card('d3', 'Q3?', ' beta  '),
      card('d4', 'Q4?', 'Gamma'),
    ], 9);

    expect(question).not.toBeNull();
    expect(question?.choices).toHaveLength(4);
    expect(question?.choices.filter((choice) => choice.text.trim().toLocaleLowerCase() === 'beta'))
      .toHaveLength(1);
  });
});
