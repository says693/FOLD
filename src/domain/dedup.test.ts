import { describe, expect, it } from 'vitest';
import { findDuplicateCardGroups } from './dedup';
import type { CardSummary } from './types';

type TestCard = CardSummary & { createdAt: string };

function card(
  id: string,
  question: string,
  extra: Partial<TestCard> = {},
): TestCard {
  return {
    id,
    conceptId: `concept-${id}`,
    conceptName: `Concept ${id}`,
    kind: 'recall',
    status: 'draft',
    mode: 'self',
    question,
    answerPreview: 'Answer',
    exerciseOrigin: 'unspecified',
    evidenceExcerpt: '',
    sourceId: null,
    sourceTitle: null,
    revisionId: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2025-01-01T00:00:00.000Z',
    dueOn: null,
    pausedReason: null,
    reps: 0,
    lapses: 0,
    ...extra,
  };
}

describe('findDuplicateCardGroups', () => {
  it('groups exact normalized questions and marks the group exact', () => {
    const groups = findDuplicateCardGroups([
      card('one', 'What is a duplicate?'),
      card('two', 'What is a duplicate?'),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      keepCardId: 'one',
      duplicateCardIds: ['two'],
      similarity: 1,
      reason: 'exact',
    });
  });

  it('normalizes punctuation, whitespace, and cloze markup before comparing', () => {
    const groups = findDuplicateCardGroups([
      card('cloze', 'The {{c1::mitochondrion::organelle}} makes energy.'),
      card('plain', 'The mitochondrion makes energy!'),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe('exact');
    expect(groups[0].similarity).toBe(1);
  });

  it('groups high-overlap questions as similar', () => {
    const groups = findDuplicateCardGroups([
      card('one', 'Explain how episodic memory supports learning.'),
      card('two', 'Explain how episodic memory supports the learning.'),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe('similar');
    expect(groups[0].similarity).toBeGreaterThanOrEqual(0.78);
  });

  it('keeps active cards ahead of draft cards, then prefers sourced and older cards', () => {
    const groups = findDuplicateCardGroups([
      card('draft-old-sourced', 'What is a duplicate card?', {
        status: 'draft',
        sourceTitle: 'Reference book',
        createdAt: '2020-01-01T00:00:00.000Z',
      }),
      card('active-new', 'What is a duplicate card?', {
        status: 'active',
        sourceTitle: null,
        createdAt: '2025-01-01T00:00:00.000Z',
      }),
    ]);

    expect(groups[0].keepCardId).toBe('active-new');
    expect(groups[0].duplicateCardIds).toEqual(['draft-old-sourced']);
  });

  it('prefers a source title and earliest creation time after status ties', () => {
    const groups = findDuplicateCardGroups([
      card('later-sourced', 'How do duplicates work?', {
        sourceTitle: 'Textbook',
        createdAt: '2024-01-01T00:00:00.000Z',
      }),
      card('earlier-unsourced', 'How do duplicates work?', {
        createdAt: '2020-01-01T00:00:00.000Z',
      }),
      card('oldest-sourced', 'How do duplicates work?', {
        sourceTitle: 'Lecture notes',
        createdAt: '2019-01-01T00:00:00.000Z',
      }),
    ]);
    expect(groups[0].keepCardId).toBe('oldest-sourced');
  });

  it('excludes archived cards', () => {
    const groups = findDuplicateCardGroups([
      card('active', 'What is a lifecycle?', { status: 'active' }),
      card('archived', 'What is a lifecycle?', { status: 'archived' }),
    ]);
    expect(groups).toEqual([]);
  });

  it('does not group unrelated or very short questions', () => {
    const groups = findDuplicateCardGroups([
      card('one', 'What causes ocean tides?'),
      card('two', 'Why do leaves change color?'),
      card('short-one', 'cat'),
      card('short-two', 'cats'),
    ]);
    expect(groups).toEqual([]);
  });
});
