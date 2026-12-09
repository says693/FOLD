import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_WEEKLY_GOAL_DAYS,
  WEEKLY_GOAL_RANGE,
  WEEKLY_GOAL_STORAGE_KEY,
  clampWeeklyGoalDays,
  computeWeeklyGoalProgress,
  loadWeeklyGoalTarget,
  saveWeeklyGoalTarget,
} from './weekly-goal';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('clampWeeklyGoalDays', () => {
  it('defines a five-day default and a three-to-seven-day range', () => {
    expect(DEFAULT_WEEKLY_GOAL_DAYS).toBe(5);
    expect(WEEKLY_GOAL_RANGE).toEqual([3, 7]);
    expect(WEEKLY_GOAL_STORAGE_KEY).toBe('fold.weeklyGoal.v1');
  });

  it.each([
    [-10, 3], [0, 3], [2.9, 3], [3, 3], [4.9, 4], [5, 5], [7, 7], [8.1, 7],
    [Number.NaN, 5], [Number.POSITIVE_INFINITY, 5], [Number.NEGATIVE_INFINITY, 5],
  ])('normalizes %s to %s', (input, expected) => {
    expect(clampWeeklyGoalDays(input)).toBe(expected);
  });
});

describe('weekly goal storage', () => {
  it('round-trips a normalized target using only the intended localStorage key', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    };
    vi.stubGlobal('localStorage', storage);
    expect(loadWeeklyGoalTarget()).toBe(5);
    expect(saveWeeklyGoalTarget(6.9)).toBe(6);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(WEEKLY_GOAL_STORAGE_KEY, '6');
    expect(loadWeeklyGoalTarget()).toBe(6);
    expect(storage.getItem).toHaveBeenLastCalledWith(WEEKLY_GOAL_STORAGE_KEY);
    expect([...values.keys()]).toEqual([WEEKLY_GOAL_STORAGE_KEY]);
  });

  it.each([
    ['6', 6], [' "7" ', 7], [' 4.9 ', 4], ['06', 6], ['-3', 3], ['100', 7],
    ['', 5], [' ', 5], ['""', 5], ['"   "', 5], ['not-json', 5], ['6days', 5],
    ['null', 5], ['true', 5], ['[]', 5], ['[6]', 5], ['{}', 5], ['{"days":6}', 5],
    ['Infinity', 5], ['NaN', 5], ['"NaN"', 5], ['1e999', 5],
  ])('loads numeric JSON or strings safely from %j', (raw, expected) => {
    expect(loadWeeklyGoalTarget({ getItem: () => raw })).toBe(expected);
  });

  it('supports explicit read-only or write-only storage and clamps saved values', () => {
    expect(loadWeeklyGoalTarget({ getItem: () => null })).toBe(5);
    const setItem = vi.fn();
    expect(saveWeeklyGoalTarget(20, { setItem })).toBe(7);
    expect(setItem).toHaveBeenLastCalledWith(WEEKLY_GOAL_STORAGE_KEY, '7');
    expect(saveWeeklyGoalTarget(-1, { setItem })).toBe(3);
    expect(saveWeeklyGoalTarget(Number.NaN, { setItem })).toBe(5);
  });

  it('tolerates explicit null, missing browser storage, and throwing accessors', () => {
    expect(loadWeeklyGoalTarget(null)).toBe(5);
    expect(saveWeeklyGoalTarget(6, null)).toBe(6);
    vi.stubGlobal('localStorage', undefined);
    expect(loadWeeklyGoalTarget()).toBe(5);
    expect(saveWeeklyGoalTarget(6)).toBe(6);

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('storage blocked'); },
    });
    expect(loadWeeklyGoalTarget()).toBe(5);
    expect(saveWeeklyGoalTarget(6)).toBe(6);
  });

  it('recovers from read denial and write quota failures', () => {
    expect(loadWeeklyGoalTarget({ getItem() { throw new Error('read denied'); } })).toBe(5);
    expect(saveWeeklyGoalTarget(4.9, { setItem() { throw new Error('quota exceeded'); } })).toBe(4);
  });
});

describe('computeWeeklyGoalProgress', () => {
  it('reports an empty week with the default target', () => {
    expect(computeWeeklyGoalProgress([])).toEqual({
      activeDays: 0, targetDays: 5, remainingDays: 5, pct: 0, achieved: false,
      statusLabel: '本周已学习 0/5 天，还差 5 天',
    });
  });

  it('deduplicates trimmed dates and counts days rather than reviews', () => {
    const days = [
      { date: ' 2026-06-01 ', reviews: 1 },
      { date: '2026-06-01', reviews: 100 },
      { date: '2026-06-02', reviews: 0 },
      { date: '2026-06-02 ', reviews: 2 },
      { date: '2026-06-03', reviews: 0 },
    ];
    expect(computeWeeklyGoalProgress(days)).toEqual({
      activeDays: 2, targetDays: 5, remainingDays: 3, pct: 40, achieved: false,
      statusLabel: '本周已学习 2/5 天，还差 3 天',
    });
  });

  it('ignores blank dates, negative reviews, and nonfinite review values', () => {
    const days = [
      { date: '', reviews: 10 }, { date: ' \n ', reviews: 10 },
      { date: 'd1', reviews: -10 }, { date: 'd1', reviews: 0.1 },
      { date: 'd1', reviews: Number.NaN }, { date: 'd1', reviews: -100 },
      { date: 'd2', reviews: Number.POSITIVE_INFINITY },
      { date: 'd3', reviews: Number.NEGATIVE_INFINITY }, { date: 'd4', reviews: 0 },
    ];
    expect(computeWeeklyGoalProgress(days, 3)).toMatchObject({ activeDays: 1, remainingDays: 2, pct: 33 });
  });

  it('aggregates before retaining the last seven unique dates in input order', () => {
    const days = Array.from({ length: 9 }, (_, index) => ({ date: `day-${index}`, reviews: index < 3 ? 1 : 0 }));
    days.push({ date: ' day-3 ', reviews: 2 });
    days.push({ date: 'day-0', reviews: 100 });
    const snapshot = days.map((day) => ({ ...day }));
    expect(computeWeeklyGoalProgress(days)).toMatchObject({ activeDays: 2, remainingDays: 3, pct: 40 });
    expect(days).toEqual(snapshot);
  });

  it('includes inactive dates when choosing the seven-day window', () => {
    const days = Array.from({ length: 8 }, (_, index) => ({ date: `day-${index}`, reviews: index === 0 ? 10 : 0 }));
    expect(computeWeeklyGoalProgress(days).activeDays).toBe(0);
  });

  it('reports achievement at the target and caps the percentage when exceeding it', () => {
    const days = Array.from({ length: 7 }, (_, index) => ({ date: `day-${index}`, reviews: 1 }));
    expect(computeWeeklyGoalProgress(days.slice(0, 3), 3)).toEqual({
      activeDays: 3, targetDays: 3, remainingDays: 0, pct: 100, achieved: true,
      statusLabel: '本周已完成 3/3 天学习目标',
    });
    expect(computeWeeklyGoalProgress(days, 3)).toEqual({
      activeDays: 7, targetDays: 3, remainingDays: 0, pct: 100, achieved: true,
      statusLabel: '本周已完成 7/3 天学习目标',
    });
  });

  it.each([[0, 3], [4.9, 4], [99, 7], [Number.NaN, 5], [Number.POSITIVE_INFINITY, 5]])('clamps target %s to %s', (target, expected) => {
    expect(computeWeeklyGoalProgress([{ date: 'today', reviews: 1 }], target))
      .toMatchObject({ targetDays: expected, remainingDays: expected - 1 });
  });

  it('accepts frozen readonly inputs without mutating them', () => {
    const days = Object.freeze([Object.freeze({ date: '2026-06-01', reviews: 2 })]);
    expect(computeWeeklyGoalProgress(days, 7).pct).toBe(14);
  });
});
