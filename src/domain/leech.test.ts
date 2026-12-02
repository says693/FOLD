import { describe, expect, it } from 'vitest';

import { detectLeeches, type LeechAction } from './leech';
import type { MistakeEntry } from './types';

function entry(overrides: Partial<MistakeEntry> = {}): MistakeEntry {
  return {
    cardId: 'card-1', conceptId: 'concept-1', conceptName: 'Concept',
    question: 'What is recall?', answer: 'Retrieving information', evidenceExcerpt: '',
    sourceTitle: null, tags: [], lapses: 0, state: 'review', wrongCount: 0, partialCount: 0,
    latestObservedErrors: [], mistakeNote: null, lastAttemptAt: null, ...overrides,
  };
}

describe('detectLeeches', () => {
  it('returns an empty report for clean entries and applies the inclusive default thresholds', () => {
    expect(detectLeeches([])).toEqual({ totalLeeches: 0, criticalCount: 0, watchCount: 0, items: [] });
    expect(detectLeeches([entry(), entry({ cardId: 'below', lapses: 2, wrongCount: 2 })]).totalLeeches).toBe(0);
    expect(detectLeeches([entry({ lapses: 3 })]).items[0]).toMatchObject({
      severity: 'watch', score: 6, recommendedAction: 'rewrite', reasons: ['遗忘 3 次'],
    });
    expect(detectLeeches([entry({ wrongCount: 3 })]).items[0].severity).toBe('watch');
    expect(detectLeeches([entry({ lapses: 2, state: 'relearning' })]).totalLeeches).toBe(1);
  });

  it('clamps custom thresholds and calculates severity, score, counts, and advice', () => {
    const report = detectLeeches([
      entry({ cardId: 'critical', lapses: 5, wrongCount: 4, partialCount: 3, state: 'relearning' }),
      entry({ cardId: 'combined', lapses: 3, wrongCount: 2 }),
      entry({ cardId: 'watch', lapses: 1, wrongCount: 1 }),
    ], { minLapses: 0, minWrong: Number.NaN });
    expect(report).toMatchObject({ totalLeeches: 3, criticalCount: 2, watchCount: 1 });
    expect(report.items[0]).toMatchObject({
      severity: 'critical', score: 27, recommendedAction: 'pause',
      reasons: ['遗忘 5 次', '判错 4 次', '处于重学状态'],
    });
    expect(report.items[0].advice).toContain('暂停');
    expect(report.items[1].severity).toBe('critical');
    expect(report.items[2].severity).toBe('watch');
  });

  it('routes every lint code to its specified action', () => {
    const cases: Array<{ code: string; card: Partial<MistakeEntry>; action: LeechAction }> = [
      { code: 'multi_part_question', card: { question: 'Why? How?' }, action: 'split' },
      { code: 'answer_too_long', card: { answer: 'a'.repeat(261) }, action: 'split' },
      { code: 'question_too_long', card: { question: 'q'.repeat(161) }, action: 'split' },
      { code: 'answer_in_question', card: { question: 'The answer is knowledge.', answer: 'knowledge' }, action: 'rewrite' },
      { code: 'unclosed_cloze', card: { question: 'Unfinished {{ cloze' }, action: 'rewrite' },
      { code: 'cloze_hint_leaks_answer', card: { question: '{{c1::Paris::Paris}}' }, action: 'rewrite' },
      { code: 'yes_no_answer', card: { question: 'Is this a claim?', answer: 'Yes' }, action: 'rewrite' },
    ];

    for (const { code, card, action } of cases) {
      const item = detectLeeches([entry({ ...card, lapses: 3 })]).items[0];
      expect(item.lintCodes, code).toContain(code);
      expect(item.recommendedAction, code).toBe(action);
      expect(item.advice.length, code).toBeGreaterThan(0);
      expect(item.reasons.length, code).toBeGreaterThan(1);
    }
  });

  it('prefers split when lint signals overlap with rewrite signals', () => {
    const item = detectLeeches([entry({
      lapses: 3, question: `${'Context '.repeat(30)}knowledge?`, answer: 'knowledge',
    })]).items[0];
    expect(item.lintCodes).toContain('question_too_long');
    expect(item.lintCodes).toContain('answer_in_question');
    expect(item.recommendedAction).toBe('split');
  });

  it('sorts critical items first, by score, and then by card ID', () => {
    const items = detectLeeches([
      entry({ cardId: 'watch-high', lapses: 4, wrongCount: 0 }),
      entry({ cardId: 'critical-z', lapses: 5 }),
      entry({ cardId: 'critical-b', lapses: 5 }),
      entry({ cardId: 'critical-high-score', lapses: 3, wrongCount: 4 }),
    ]).items;
    expect(items.map(({ entry: item }) => item.cardId))
      .toEqual(['critical-high-score', 'critical-b', 'critical-z', 'watch-high']);
  });
});
