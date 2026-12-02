import { describe, expect, it } from 'vitest';

import { computeLearningInsights } from './insights';
import type { CardRecord, ConceptRecord, SourceRecord } from './types';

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
});
