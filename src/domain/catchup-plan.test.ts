import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CATCHUP_RESTORE_STORAGE_KEY,
  clearCatchupRestore,
  computeCatchupPlan,
  loadCatchupRestore,
  saveCatchupRestore,
} from './catchup-plan';

class MemoryStorage {
  private values = new Map<string, string>();
  failReads = false;
  failWrites = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error('read denied');
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota exceeded');
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catch-up planning', () => {
  it('stays quiet below ten overdue items and sanitizes invalid counts', () => {
    const plan = computeCatchupPlan({ overdueCount: 9.8, currentDailyNew: 10, currentDailyReview: 40 });
    expect(plan).toMatchObject({
      needed: false,
      overdueCount: 9,
      recommendedDailyNew: 10,
      recommendedDailyReview: 40,
      headline: '暂不需要追赶计划',
    });
    expect(computeCatchupPlan({ overdueCount: -3, currentDailyNew: 10, currentDailyReview: 40 }).overdueCount).toBe(0);
    expect(computeCatchupPlan({ overdueCount: Infinity, currentDailyNew: 10, currentDailyReview: 40 }).overdueCount).toBe(0);
  });

  it.each([
    [3, 4],
    [5, 2],
    [7, 2],
  ] as const)('uses the %i-day target for extra reviews', (targetDays, extraPerDay) => {
    const plan = computeCatchupPlan({ overdueCount: 10, currentDailyNew: 20, currentDailyReview: 15, targetDays });
    expect(plan.targetDays).toBe(targetDays);
    expect(plan.extraPerDay).toBe(extraPerDay);
    expect(plan.needed).toBe(true);
    expect(plan.recommendedDailyNew).toBe(1);
    expect(plan.recommendedDailyReview).toBe(15);
    expect(plan.estimatedDaysAtCurrentLimit).toBe(1);
    expect(plan.detail).toContain('每日新卡暂降至 1 张');
  });

  it('raises review quota enough for the target while respecting the scheduler cap', () => {
    const plan = computeCatchupPlan({ overdueCount: 100, currentDailyNew: 0, currentDailyReview: 2, targetDays: 5 });
    expect(plan.recommendedDailyNew).toBe(1);
    expect(plan.recommendedDailyReview).toBe(30);
    expect(computeCatchupPlan({ overdueCount: 10000, currentDailyNew: 1, currentDailyReview: 1 }).recommendedDailyReview).toBe(500);
  });

  it('estimates days at the current limit and handles an empty backlog', () => {
    expect(computeCatchupPlan({ overdueCount: 0, currentDailyNew: 10, currentDailyReview: 0 })
      .estimatedDaysAtCurrentLimit).toBe(0);
    expect(computeCatchupPlan({ overdueCount: 10, currentDailyNew: 10, currentDailyReview: 0 })
      .estimatedDaysAtCurrentLimit).toBe(10);
    expect(computeCatchupPlan({ overdueCount: 10, currentDailyNew: 10, currentDailyReview: 6 })
      .estimatedDaysAtCurrentLimit).toBe(2);
  });
});

describe('catch-up restore snapshot', () => {
  const snapshot = {
    previousDailyNew: 30,
    previousDailyReview: 80,
    appliedAt: '2026-12-03T10:30:00.000Z',
    targetDays: 5 as const,
  };

  it('saves, loads sanitized values, and clears the browser-local snapshot', () => {
    saveCatchupRestore({ ...snapshot, previousDailyNew: 0.4, previousDailyReview: 900 }, storage);
    expect(loadCatchupRestore(storage)).toEqual({
      ...snapshot,
      previousDailyNew: 1,
      previousDailyReview: 500,
    });
    clearCatchupRestore(storage);
    expect(loadCatchupRestore(storage)).toBeNull();
  });

  it('returns null for missing, malformed, polluted, or invalid snapshots', () => {
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.setItem(CATCHUP_RESTORE_STORAGE_KEY, '{bad json');
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.setItem(CATCHUP_RESTORE_STORAGE_KEY, '{"__proto__":{"polluted":true}}');
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.setItem(CATCHUP_RESTORE_STORAGE_KEY, JSON.stringify({ ...snapshot, targetDays: 4 }));
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.setItem(CATCHUP_RESTORE_STORAGE_KEY, JSON.stringify({ ...snapshot, appliedAt: 'not a date' }));
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.setItem(CATCHUP_RESTORE_STORAGE_KEY, JSON.stringify({ ...snapshot, previousDailyNew: -1 }));
    expect(loadCatchupRestore(storage)).toBeNull();
  });

  it('ignores invalid snapshots on save and tolerates unavailable storage', () => {
    saveCatchupRestore({ ...snapshot, previousDailyReview: 0 }, storage);
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.failReads = true;
    expect(loadCatchupRestore(storage)).toBeNull();
    storage.failReads = false;
    storage.failWrites = true;
    expect(() => saveCatchupRestore(snapshot, storage)).not.toThrow();
    expect(() => clearCatchupRestore({
      getItem: () => null,
      setItem: () => { throw new Error('write denied'); },
      removeItem: () => { throw new Error('remove denied'); },
    })).not.toThrow();
  });

  it('returns null when accessing browser storage throws', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('storage unavailable'); },
    });
    expect(loadCatchupRestore()).toBeNull();
    expect(() => saveCatchupRestore(snapshot)).not.toThrow();
    expect(() => clearCatchupRestore()).not.toThrow();
  });
});
