import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeExamPacing, EXAM_GOAL_STORAGE_KEY, loadExamGoal, saveExamGoal } from './study-plan';
import type { ExamGoal, LearningInsights } from './types';

const goal: ExamGoal = { title: '期末考试', targetDate: '2026-12-13', updatedAt: '2026-12-03T00:00:00Z' };
const insights: Pick<LearningInsights, 'activeCardCount' | 'draftCount' | 'overdueCount' | 'mastery'> = {
  activeCardCount: 100, draftCount: 10, overdueCount: 5,
  mastery: { fresh: 30, weak: 10, consolidating: 40, mastered: 20, total: 100 },
};

afterEach(() => vi.unstubAllGlobals());

function mockStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => data.set(key, value)),
    removeItem: vi.fn((key: string) => data.delete(key)),
  };
  vi.stubGlobal('window', { localStorage: storage });
  return { data, storage };
}

describe('exam goal local storage', () => {
  it('loads, saves and clears a valid goal under the stable key', () => {
    const { data } = mockStorage();
    expect(loadExamGoal()).toBeNull();
    saveExamGoal({ ...goal, title: '  期末考试  ' });
    expect(JSON.parse(data.get(EXAM_GOAL_STORAGE_KEY)!)).toEqual(goal);
    expect(loadExamGoal()).toEqual(goal);
    saveExamGoal(null);
    expect(loadExamGoal()).toBeNull();
    expect(data.has(EXAM_GOAL_STORAGE_KEY)).toBe(false);
  });

  it.each([
    { ...goal, title: '  ' },
    { ...goal, targetDate: '2026-02-30' },
    { ...goal, targetDate: '2026-2-03' },
    { ...goal, targetDate: '2026-12-13T00:00:00Z' },
  ])('ignores malformed titles and dates on load and save: %j', (invalid) => {
    const { data, storage } = mockStorage();
    data.set(EXAM_GOAL_STORAGE_KEY, JSON.stringify(invalid));
    expect(loadExamGoal()).toBeNull();
    saveExamGoal(invalid);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('is safe without a browser, with corrupt JSON and when private-mode storage throws', () => {
    vi.stubGlobal('window', undefined);
    expect(loadExamGoal()).toBeNull();
    expect(() => saveExamGoal(goal)).not.toThrow();
    const { data } = mockStorage();
    data.set(EXAM_GOAL_STORAGE_KEY, '{bad json');
    expect(loadExamGoal()).toBeNull();
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('blocked'); },
    });
    expect(loadExamGoal()).toBeNull();
    expect(() => saveExamGoal(goal)).not.toThrow();
    expect(() => saveExamGoal(null)).not.toThrow();
  });
});

describe('computeExamPacing', () => {
  it('spreads pending new cards and reviews across days and prioritizes overdue work', () => {
    const result = computeExamPacing(goal, insights, { dailyNew: 10, dailyReview: 50 }, '2026-12-03');
    expect(result).toMatchObject({
      daysLeft: 10, isPast: false, totalPending: 50, activeCards: 100, draftCount: 10,
      dueOrOverdueCount: 5, recommendedDailyNew: 4, recommendedDailyReview: 7, feasibility: 'comfortable',
    });
    expect(result.statusLabel).toContain('10 天');
  });

  it('distinguishes steady and intense loads against configured daily limits', () => {
    expect(computeExamPacing(goal, insights, { dailyNew: 5, dailyReview: 10 }, '2026-12-03').feasibility)
      .toBe('steady');
    const intense = computeExamPacing(goal, insights, { dailyNew: 3, dailyReview: 5 }, '2026-12-03');
    expect(intense.feasibility).toBe('intense');
    expect(intense.statusLabel).toContain('任务较紧');
  });

  it('handles today and past deadlines with finite recommendations and a signed day count', () => {
    const today = computeExamPacing(goal, insights, { dailyNew: 0, dailyReview: 0 }, '2026-12-13');
    expect(today).toMatchObject({ daysLeft: 0, isPast: false, feasibility: 'intense', recommendedDailyNew: 40 });
    expect(today.statusLabel).toContain('今天');
    const past = computeExamPacing(goal, insights, { dailyNew: 10, dailyReview: 50 }, '2026-12-15');
    expect(past).toMatchObject({ daysLeft: -2, isPast: true, feasibility: 'overdue' });
    expect(past.statusLabel).toContain('已过 2 天');
    expect(Number.isFinite(past.recommendedDailyReview)).toBe(true);
  });

  it('uses calendar days across leap days and month/year boundaries without mutating inputs', () => {
    const before = structuredClone(insights);
    expect(computeExamPacing({ ...goal, targetDate: '2028-03-01' }, insights,
      { dailyNew: 10, dailyReview: 50 }, '2028-02-28').daysLeft).toBe(2);
    expect(computeExamPacing({ ...goal, targetDate: '2027-01-01' }, insights,
      { dailyNew: 10, dailyReview: 50 }, '2026-12-31').daysLeft).toBe(1);
    expect(insights).toEqual(before);
  });

  it('recommends zero work for an empty collection', () => {
    const empty = {
      activeCardCount: 0, draftCount: 0, overdueCount: 0,
      mastery: { fresh: 0, weak: 0, consolidating: 0, mastered: 0, total: 0 },
    };
    expect(computeExamPacing(goal, empty, { dailyNew: 10, dailyReview: 50 }, '2026-12-03'))
      .toMatchObject({ totalPending: 0, recommendedDailyNew: 0, recommendedDailyReview: 0, feasibility: 'comfortable' });
  });
});
