import { describe, expect, it } from 'vitest';

import { computeLearningInsights } from './insights';
import { addDaysIso } from './scheduler';
import type { AttemptRecord, CardRecord, ConceptRecord, ReviewRecord, SourceRecord } from './types';

function makeConcept(
  id: string,
  options: {
    state?: ConceptRecord['state'];
    lapses?: number;
    intervalDays?: number;
    dueOn?: string | null;
    sourceId?: string | null;
    archivedAt?: string | null;
  } = {},
): ConceptRecord {
  return {
    id,
    sourceId: options.sourceId ?? null,
    chunkId: null,
    name: id,
    origin: 'test',
    state: options.state ?? 'new',
    ease: 2.5,
    intervalDays: options.intervalDays ?? 0,
    reps: 0,
    lapses: options.lapses ?? 0,
    dueOn: options.dueOn ?? null,
    lastReviewedAt: null,
    scheduler: 'fold-sm2e-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    archivedAt: options.archivedAt ?? null,
  };
}

function makeCard(id: string, conceptId: string, status: CardRecord['status']): CardRecord {
  return {
    id,
    conceptId,
    sessionId: null,
    kind: 'recall',
    status,
    mode: 'self',
    currentRevisionId: `rev-${id}`,
    pausedReason: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    archivedAt: null,
  };
}

function makeSource(id: string, title: string, archivedAt: string | null = null): SourceRecord {
  return {
    id,
    title,
    kind: 'md',
    origin: 'import',
    trustTier: 1,
    note: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastReadAt: null,
    archivedAt,
  };
}

describe('computeLearningInsights', () => {
  it('counts mutually exclusive mastery buckets and excludes drafts and archived concepts', () => {
    const concepts = [
      makeConcept('fresh', { sourceId: 'source-a' }),
      makeConcept('weak', { state: 'review', lapses: 2, dueOn: '2026-12-02', sourceId: 'source-a' }),
      makeConcept('relearning', { state: 'relearning' }),
      makeConcept('mastered', { state: 'review', intervalDays: 21, dueOn: '2026-12-03' }),
      makeConcept('consolidating', { state: 'learning', dueOn: '2026-12-04' }),
      makeConcept('archived', { archivedAt: '2026-12-01T00:00:00.000Z' }),
      makeConcept('draft-only'),
    ];
    const cards = [
      makeCard('c-fresh', 'fresh', 'active'),
      makeCard('c-weak', 'weak', 'active'),
      makeCard('c-relearning', 'relearning', 'paused'),
      makeCard('c-mastered', 'mastered', 'active'),
      makeCard('c-consolidating', 'consolidating', 'active'),
      makeCard('c-draft', 'draft-only', 'draft'),
      makeCard('c-archived-concept', 'archived', 'active'),
    ];
    const insights = computeLearningInsights(
      concepts,
      cards,
      [makeSource('source-a', '材料 A'), makeSource('source-hidden', '已归档', '2026-12-01T00:00:00.000Z')],
      '2026-12-03',
    );

    expect(insights).toMatchObject({
      localDate: '2026-12-03',
      activeCardCount: 5,
      draftCount: 1,
      pausedCount: 1,
      weakCount: 2,
      overdueCount: 1,
      mastery: { fresh: 1, consolidating: 1, mastered: 1, weak: 2, total: 5 },
    });
    expect(insights.next7).toEqual([
      { date: '2026-12-03', label: '今天', count: 2 },
      { date: '2026-12-04', label: '明天', count: 1 },
      { date: '2026-12-05', label: '12/05', count: 0 },
      { date: '2026-12-06', label: '12/06', count: 0 },
      { date: '2026-12-07', label: '12/07', count: 0 },
      { date: '2026-12-08', label: '12/08', count: 0 },
      { date: '2026-12-09', label: '12/09', count: 0 },
    ]);
    expect(insights.practiceSources).toEqual([{ id: 'source-a', title: '材料 A', count: 2 }]);
  });

  it('does not count paused-only cards in active workload or source practice counts', () => {
    const insights = computeLearningInsights(
      [makeConcept('paused-concept', { sourceId: 'source-a' })],
      [makeCard('paused-card', 'paused-concept', 'paused')],
      [makeSource('source-a', '材料 A')],
      '2026-12-03',
    );
    expect(insights.activeCardCount).toBe(0);
    expect(insights.mastery.total).toBe(1);
    expect(insights.practiceSources).toEqual([]);
  });

  it('returns exactly 84 calendar cells ending today with confirmed-review level boundaries', () => {
    const localDate = '2026-12-03';
    const firstDate = addDaysIso(localDate, -83);
    const counts = [0, 1, 2, 3, 5, 6, 9, 10];
    const reviews: ReviewRecord[] = counts.flatMap((count, offset) =>
      Array.from({ length: count }, (_, index) => ({
        id: `review-${offset}-${index}`, attemptId: `attempt-${offset}-${index}`,
        conceptId: 'concept', cardId: 'card', revisionId: 'revision', grade: 2,
        mode: 'self', scheduler: 'fold-sm2e-1', localDate: addDaysIso(firstDate, offset),
        stateBefore: '{}', stateAfter: '{}', reviewedAt: `${localDate}T00:00:00Z`,
      })));
    reviews.push(
      { ...reviews[0], id: 'outside-before', localDate: addDaysIso(firstDate, -1) },
      { ...reviews[0], id: 'outside-after', localDate: addDaysIso(localDate, 1) },
      { ...reviews[0], id: 'today', localDate },
    );
    const insights = computeLearningInsights([], [], [], localDate, reviews);
    expect(insights.heatmap).toHaveLength(84);
    expect(insights.heatmap[0]).toEqual({ date: firstDate, count: 0, level: 0 });
    expect(insights.heatmap[83]).toEqual({ date: localDate, count: 1, level: 1 });
    expect(insights.heatmap.slice(0, 8).map((cell) => cell.level)).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    expect(insights.heatmap.slice(0, 8).map((cell) => cell.count)).toEqual(counts);
    expect(insights.heatmap.every((cell, index) => cell.date === addDaysIso(firstDate, index))).toBe(true);
    expect(computeLearningInsights([], [], [], localDate).heatmap.every((cell) => cell.level === 0)).toBe(true);
  });

  it('counts mistakes from lapses or wrong/partial attempts without counting attempts as reviews', () => {
    const makeAttempt = (id: string, verdict: AttemptRecord['verdict']): AttemptRecord => ({
      id, assignmentId: null, conceptId: id, cardId: id, revisionId: `rev-${id}`,
      localDate: '2026-12-03', firstAnswer: '', draft: '', hintUsed: false, hintText: null,
      practiceAnswers: [], feedback: null, verdict, suggestedGrade: null, feedbackMode: 'self',
      aiError: null, status: 'feedback', isDemo: false, startedAt: '2026-12-03T00:00:00Z',
      answeredAt: null, feedbackAt: null, confirmedAt: null, latencyMs: null,
    });
    const concepts = [
      makeConcept('lapsed', { lapses: 1 }), makeConcept('wrong'), makeConcept('partial'), makeConcept('archived'),
    ];
    const cards = [
      makeCard('lapsed', 'lapsed', 'active'), makeCard('wrong', 'wrong', 'draft'),
      makeCard('partial', 'partial', 'paused'), makeCard('archived', 'archived', 'archived'),
    ];
    const attempts = [makeAttempt('wrong', 'wrong'), makeAttempt('partial', 'partial'), makeAttempt('archived', 'wrong')];
    const before = structuredClone({ concepts, cards, attempts });
    const insights = computeLearningInsights(concepts, cards, [], '2026-12-03', [], attempts);
    expect(insights.mistakeCount).toBe(3);
    expect(insights.heatmap.every((cell) => cell.count === 0)).toBe(true);
    expect({ concepts, cards, attempts }).toEqual(before);
  });
});
