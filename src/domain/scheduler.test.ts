import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DAILY_NEW,
  DEFAULT_DAILY_REVIEW,
  SCHEDULER_ID,
  addDaysIso,
  applyGrade,
  computeQueueStats,
  defaultScheduleState,
  formatIntervalLabel,
  getLocalDateKey,
  isDueReviewConcept,
  isNewConcept,
  isValidTimezone,
  nextDueLabel,
  previewScheduleGrades,
  selectNextCandidate,
  type QueueCandidate,
} from './scheduler';
import type { ConceptRecord } from './types';

function makeConcept(overrides: Partial<ConceptRecord> = {}): ConceptRecord {
  return {
    id: 'con_1',
    sourceId: null,
    chunkId: null,
    name: '测试概念',
    origin: 'user_selected',
    state: 'new',
    ease: 2.5,
    intervalDays: 0,
    reps: 0,
    lapses: 0,
    dueOn: null,
    lastReviewedAt: null,
    scheduler: SCHEDULER_ID,
    createdAt: '2026-11-15T00:00:00Z',
    archivedAt: null,
    ...overrides,
  };
}

describe('fold-sm2e-1 scheduler math', () => {
  it('handles grade 0..3 transitions accurately from new and review states', () => {
    const s0 = defaultScheduleState();
    const g2 = applyGrade(s0, 2, '2026-11-15');
    expect(g2).toEqual({
      ease: 2.5,
      intervalDays: 1,
      reps: 1,
      lapses: 0,
      state: 'review',
      dueOn: '2026-11-16',
    });

    const g2Second = applyGrade(g2, 2, '2026-11-16');
    expect(g2Second).toEqual({
      ease: 2.5,
      intervalDays: 3,
      reps: 2,
      lapses: 0,
      state: 'review',
      dueOn: '2026-11-19',
    });

    const g3Third = applyGrade(g2Second, 3, '2026-11-19');
    // round(3 * 2.5) = 8; * 1.3 = 10.4 -> round = 10; ease = 2.6
    expect(g3Third).toEqual({
      ease: 2.6,
      intervalDays: 10,
      reps: 3,
      lapses: 0,
      state: 'review',
      dueOn: '2026-11-29',
    });

    const g1Hard = applyGrade(g3Third, 1, '2026-11-29');
    // round(10 * 2.6) = 26; * 0.6 = 15.6 -> 16; ease = 2.45
    expect(g1Hard).toEqual({
      ease: 2.45,
      intervalDays: 16,
      reps: 4,
      lapses: 0,
      state: 'review',
      dueOn: '2026-12-15',
    });

    const g0Lapse = applyGrade(g1Hard, 0, '2026-12-15');
    expect(g0Lapse).toEqual({
      ease: 2.25,
      intervalDays: 1,
      reps: 0,
      lapses: 1,
      state: 'relearning',
      dueOn: '2026-12-16',
    });
  });

  it('makes "easy" schedule further out than "good" on the first step', () => {
    for (const start of [
      defaultScheduleState(),
      { ease: 2.3, intervalDays: 1, reps: 0, lapses: 1, state: 'relearning' as const, dueOn: '2026-11-15' },
    ]) {
      const good = applyGrade(start, 2, '2026-11-15');
      const easy = applyGrade(start, 3, '2026-11-15');
      expect(good.intervalDays).toBe(1);
      expect(easy.intervalDays).toBe(3);
      // The second step keeps the earned interval instead of shrinking back to 3 days.
      expect(applyGrade(easy, 2, easy.dueOn).intervalDays).toBeGreaterThan(easy.intervalDays);
    }
  });

  it('keeps easy strictly longer than good for every review state', () => {
    for (const reps of [1, 2, 3, 6]) {
      for (const intervalDays of [1, 2, 3, 10, 40]) {
        const state = { ease: 1.3, intervalDays, reps, lapses: 0, state: 'review' as const, dueOn: '2026-11-15' };
        const good = applyGrade(state, 2, '2026-11-15').intervalDays;
        const easy = applyGrade(state, 3, '2026-11-15').intervalDays;
        if (good < 365) expect(easy).toBeGreaterThan(good);
      }
    }
  });

  it('clamps ease within [1.3, 3.0] and interval within [1, 365]', () => {
    const lowEase = applyGrade(
      { ease: 1.35, intervalDays: 1, reps: 2, lapses: 2, state: 'relearning', dueOn: '2026-11-15' },
      0,
      '2026-11-15',
    );
    expect(lowEase.ease).toBe(1.3);

    const maxInterval = applyGrade(
      { ease: 3.0, intervalDays: 200, reps: 8, lapses: 0, state: 'review', dueOn: '2026-11-15' },
      3,
      '2026-11-15',
    );
    expect(maxInterval.ease).toBe(3.0);
    expect(maxInterval.intervalDays).toBe(365);
  });

  it('rejects out-of-range or non-integer grades', () => {
    expect(() => applyGrade(defaultScheduleState(), -1, '2026-11-15')).toThrow();
    expect(() => applyGrade(defaultScheduleState(), 4, '2026-11-15')).toThrow();
    expect(() => applyGrade(defaultScheduleState(), 1.5, '2026-11-15')).toThrow();
  });
});

describe('SM-2e interval previews', () => {
  it.each([
    ['new', defaultScheduleState()],
    [
      'review',
      { ease: 2.45, intervalDays: 16, reps: 4, lapses: 0, state: 'review' as const, dueOn: '2026-11-15' },
    ],
    [
      'relearning',
      { ease: 2.3, intervalDays: 1, reps: 0, lapses: 1, state: 'relearning' as const, dueOn: '2026-11-16' },
    ],
  ])('matches applyGrade for each grade from %s state without mutation', (_name, current) => {
    const before = structuredClone(current);
    const previews = previewScheduleGrades(current, '2026-11-15');

    for (const grade of [0, 1, 2, 3] as const) {
      const expected = applyGrade(current, grade, '2026-11-15');
      expect(previews[grade]).toMatchObject({
        intervalDays: expected.intervalDays,
        dueOn: expected.dueOn,
        state: expected.state,
      });
    }
    expect(current).toEqual(before);
  });

  it('formats interval labels at day, month, and year boundaries', () => {
    expect(formatIntervalLabel(0, 'review')).toBe('今天');
    expect(formatIntervalLabel(1, 'review')).toBe('1 天后');
    expect(formatIntervalLabel(1, 'relearning')).toBe('明天重学');
    expect(formatIntervalLabel(14, 'review')).toBe('14 天后');
    expect(formatIntervalLabel(45, 'review')).toBe('1.5 个月后');
    expect(formatIntervalLabel(60, 'review')).toBe('2 个月后');
    expect(formatIntervalLabel(365, 'review')).toBe('1 年后');
    expect(formatIntervalLabel(548, 'review')).toBe('1.5 年后');
  });
});

describe('relearning vs new classification & 10/50 queue priority', () => {
  it('never misclassifies a lapsed concept with reps=0 as new and respects dueOn', () => {
    const lapsedToday = applyGrade(defaultScheduleState(), 0, '2026-11-15');
    const concept = makeConcept({
      ...lapsedToday,
      id: 'con_lapsed',
    });

    // Must NOT be treated as new even though reps === 0
    expect(isNewConcept(concept)).toBe(false);
    // Due tomorrow (2026-11-16), so NOT due on 2026-11-15
    expect(isDueReviewConcept(concept, '2026-11-15')).toBe(false);
    // Due on 2026-11-16 as a review concept
    expect(isDueReviewConcept(concept, '2026-11-16')).toBe(true);
  });

  it('never classifies learning state as new even if reps=0', () => {
    const learning = makeConcept({
      state: 'learning',
      reps: 0,
      lapses: 0,
      dueOn: '2026-11-15',
    });
    expect(isNewConcept(learning)).toBe(false);
    expect(isDueReviewConcept(learning, '2026-11-15')).toBe(true);
  });

  it('prioritizes 50 due reviews before 10 new concepts under default 10/50 budget', () => {
    expect(DEFAULT_DAILY_NEW).toBe(10);
    expect(DEFAULT_DAILY_REVIEW).toBe(50);

    const candidates: QueueCandidate[] = [
      {
        concept: makeConcept({ id: 'new_1', createdAt: '2026-11-10T00:00:00Z' }),
        kind: 'new',
        abandonedTodayCount: 0,
      },
      {
        concept: makeConcept({
          id: 'rev_2',
          state: 'review',
          reps: 2,
          dueOn: '2026-11-15',
          createdAt: '2026-11-12T00:00:00Z',
        }),
        kind: 'review',
        abandonedTodayCount: 0,
      },
      {
        concept: makeConcept({
          id: 'rev_1',
          state: 'relearning',
          reps: 0,
          lapses: 1,
          dueOn: '2026-11-14',
          createdAt: '2026-11-11T00:00:00Z',
        }),
        kind: 'review',
        abandonedTodayCount: 0,
      },
    ];

    const statsWithReviewBudget = computeQueueStats({
      dueCount: 2,
      newAvailable: 1,
      reviewServedToday: 49,
      newServedToday: 0,
      reviewLimit: DEFAULT_DAILY_REVIEW,
      newLimit: DEFAULT_DAILY_NEW,
      openReviewToday: 0,
      completedToday: 49,
      blockedCount: 0,
    });
    expect(statsWithReviewBudget.reviewRemaining).toBe(1);
    expect(selectNextCandidate(candidates, statsWithReviewBudget)?.concept.id).toBe('rev_1');

    // When review quota (50) is exhausted, serves new up to 10
    const statsReviewExhausted = computeQueueStats({
      dueCount: 2,
      newAvailable: 1,
      reviewServedToday: 50,
      newServedToday: 9,
      reviewLimit: DEFAULT_DAILY_REVIEW,
      newLimit: DEFAULT_DAILY_NEW,
      openReviewToday: 0,
      completedToday: 59,
      blockedCount: 0,
    });
    expect(statsReviewExhausted.reviewRemaining).toBe(0);
    expect(statsReviewExhausted.newRemaining).toBe(1);
    expect(statsReviewExhausted.backlog).toBe(2);
    expect(selectNextCandidate(candidates, statsReviewExhausted)?.concept.id).toBe('new_1');
  });

  it('rotates away from concepts abandoned today', () => {
    const candidates: QueueCandidate[] = [
      {
        concept: makeConcept({ id: 'new_abandoned', createdAt: '2026-11-01T00:00:00Z' }),
        kind: 'new',
        abandonedTodayCount: 1,
      },
      {
        concept: makeConcept({ id: 'new_fresh', createdAt: '2026-11-02T00:00:00Z' }),
        kind: 'new',
        abandonedTodayCount: 0,
      },
    ];
    const picked = selectNextCandidate(candidates, { reviewRemaining: 50, newRemaining: 10 });
    expect(picked?.concept.id).toBe('new_fresh');
  });
});

describe('IANA timezone localDate & date arithmetic', () => {
  it('computes distinct localDate across America/New_York and Asia/Shanghai', () => {
    // 2026-11-15T03:30:00Z is 2026-11-15 11:30 in Asia/Shanghai (+8),
    // and 2026-11-14 22:30 in America/New_York (-5 EST)
    const utcMoment = new Date('2026-11-15T03:30:00Z');
    expect(getLocalDateKey('Asia/Shanghai', utcMoment)).toBe('2026-11-15');
    expect(getLocalDateKey('America/New_York', utcMoment)).toBe('2026-11-14');
  });

  it('validates IANA timezones and performs DST-safe ISO day math', () => {
    expect(isValidTimezone('Asia/Shanghai')).toBe(true);
    expect(isValidTimezone('America/New_York')).toBe(true);
    expect(isValidTimezone('Mars/Olympus_Mons')).toBe(false);

    expect(addDaysIso('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDaysIso('2024-02-28', 1)).toBe('2024-02-29'); // leap year
    expect(nextDueLabel('2026-11-16', '2026-11-15')).toBe('明天到期');
    expect(nextDueLabel('2026-11-18', '2026-11-15')).toBe('3 天后到期');
  });
});
