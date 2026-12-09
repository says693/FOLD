import { describe, expect, it } from 'vitest';

import { MAX_SESSION_ENTRIES, recordSessionEntry, summarizeReviewSession } from './session-summary';
import type { ReviewSessionEntry } from './session-summary';

function entry(index: number, overrides: Partial<ReviewSessionEntry> = {}): ReviewSessionEntry {
  return {
    attemptId: `attempt-${index}`,
    cardId: `card-${index}`,
    conceptName: `Concept ${index}`,
    grade: 2,
    latencyMs: null,
    intervalDays: 1,
    ...overrides,
  };
}

describe('review session summaries', () => {
  it('records entries without mutating input and deduplicates trimmed attempt ids', () => {
    const original = [entry(1)];
    const recorded = recordSessionEntry(original, entry(2, { attemptId: ' attempt-2 ' }));
    expect(original).toHaveLength(1);
    expect(recorded.map((item) => item.attemptId)).toEqual(['attempt-1', 'attempt-2']);
    expect(recordSessionEntry(recorded, entry(3, { attemptId: ' attempt-2 ' }))).toEqual(recorded);
    expect(recordSessionEntry([], entry(4, { attemptId: '  ' }))).toHaveLength(1);
  });

  it('keeps the latest 1000 entries', () => {
    const entries = Array.from({ length: MAX_SESSION_ENTRIES + 5 }, (_, index) => entry(index));
    const limited = recordSessionEntry(entries, entry(MAX_SESSION_ENTRIES + 10));
    expect(limited).toHaveLength(MAX_SESSION_ENTRIES);
    expect(limited[0].attemptId).toBe('attempt-6');
    expect(limited.at(-1)?.attemptId).toBe(`attempt-${MAX_SESSION_ENTRIES + 10}`);
  });

  it('counts grades, retention, relearning, and finite non-negative latency averages', () => {
    const stats = summarizeReviewSession([
      entry(1, { grade: 0, latencyMs: 0 }),
      entry(2, { grade: 1, latencyMs: 1000 }),
      entry(3, { grade: 2, latencyMs: 2000 }),
      entry(4, { grade: 3, latencyMs: -10 }),
      entry(5, { grade: 3, latencyMs: Number.NaN }),
    ]);
    expect(stats.gradeCounts).toEqual({ 0: 1, 1: 1, 2: 1, 3: 2 });
    expect(stats.totalConfirmed).toBe(5);
    expect(stats.retentionPct).toBe(60);
    expect(stats.relearningCount).toBe(1);
    expect(stats.avgLatencyMs).toBe(1000);
    expect(stats.summaryText).toBe('本轮已确认 5 张，记住率 60%，均速 1 秒');
  });

  it('uses concise sub-second durations and omits latency when none is valid', () => {
    expect(summarizeReviewSession([entry(1, { latencyMs: 300 })]).summaryText)
      .toBe('本轮已确认 1 张，记住率 100%，均速 <1 秒');
    expect(summarizeReviewSession([entry(1, { latencyMs: 0 })]).summaryText)
      .toBe('本轮已确认 1 张，记住率 100%，均速 <1 秒');
    expect(summarizeReviewSession([entry(1, { latencyMs: null })]).summaryText)
      .toBe('本轮已确认 1 张，记住率 100%');
  });

  it('returns an empty summary and null rates for an empty session', () => {
    expect(summarizeReviewSession([])).toEqual({
      totalConfirmed: 0,
      gradeCounts: { 0: 0, 1: 0, 2: 0, 3: 0 },
      retentionPct: null,
      avgLatencyMs: null,
      relearningCount: 0,
      summaryText: '',
    });
  });
});
