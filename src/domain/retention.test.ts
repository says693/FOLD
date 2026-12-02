import { describe, expect, it } from 'vitest';

import { computeRetentionAnalytics } from './retention';
import type { ReviewRecord } from './types';

type ReviewInput = Pick<ReviewRecord, 'grade' | 'reviewedAt'>;
const now = new Date(2026, 11, 3, 23, 59, 59);
const DAY_MS = 24 * 60 * 60 * 1000;

function review(grade: ReviewInput['grade'], date: Date = now): ReviewInput {
  return { grade, reviewedAt: date.toISOString() };
}

function atHour(hour: number, count: number, retained: number): ReviewInput[] {
  return Array.from({ length: count }, (_, index) => review(
    index < retained ? 2 : 0, new Date(2026, 11, 2, hour, index),
  ));
}

describe('computeRetentionAnalytics', () => {
  it('returns null overall/windows and all five empty slots without reviews', () => {
    const result = computeRetentionAnalytics([], now);
    expect(result).toMatchObject({
      totalReviews: 0, overallRetentionPct: null, recent7dRetentionPct: null,
      recent30dRetentionPct: null, bestTimeSlot: null,
      ratings: { again: 0, hard: 0, good: 0, easy: 0, total: 0 },
    });
    expect(result.timeSlots.map((slot) => slot.slot)).toEqual([
      'early_morning', 'morning', 'afternoon', 'evening', 'late_night',
    ]);
    expect(result.timeSlots.every((slot) => slot.count === 0 && slot.retentionPct === 0
      && slot.label.length > 0)).toBe(true);
  });

  it('maps all four grades to ratings and counts only good/easy as retained', () => {
    const result = computeRetentionAnalytics([review(0), review(1), review(2), review(3)], now);
    expect(result.ratings).toEqual({ again: 1, hard: 1, good: 1, easy: 1, total: 4 });
    expect(result.totalReviews).toBe(4);
    expect(result.overallRetentionPct).toBe(50);
    expect(result.recent7dRetentionPct).toBe(50);
    expect(result.recent30dRetentionPct).toBe(50);
    expect(result.bestTimeSlot).toBeNull();
  });

  it('rounds percentages to integers and distinguishes zero retention from no reviews', () => {
    expect(computeRetentionAnalytics([review(0), review(1), review(2)], now).overallRetentionPct).toBe(33);
    expect(computeRetentionAnalytics([review(1), review(2), review(3)], now).overallRetentionPct).toBe(67);
    const result = computeRetentionAnalytics([review(0)], now);
    expect(result.overallRetentionPct).toBe(0);
    expect(result.recent7dRetentionPct).toBe(0);
    expect(result.recent30dRetentionPct).toBe(0);
  });

  it('uses inclusive trailing 7/30 times 24-hour boundaries through now', () => {
    const result = computeRetentionAnalytics([
      review(2),
      review(0, new Date(now.getTime() - 7 * DAY_MS)),
      review(3, new Date(now.getTime() - 7 * DAY_MS - 1)),
      review(2, new Date(now.getTime() - 30 * DAY_MS)),
      review(0, new Date(now.getTime() - 30 * DAY_MS - 1)),
    ], now);
    expect(result.totalReviews).toBe(5);
    expect(result.overallRetentionPct).toBe(60);
    expect(result.recent7dRetentionPct).toBe(50);
    expect(result.recent30dRetentionPct).toBe(75);
  });

  it('returns null for empty recent windows while retaining older valid history', () => {
    const result = computeRetentionAnalytics([review(3, new Date(now.getTime() - 31 * DAY_MS))], now);
    expect(result.totalReviews).toBe(1);
    expect(result.overallRetentionPct).toBe(100);
    expect(result.recent7dRetentionPct).toBeNull();
    expect(result.recent30dRetentionPct).toBeNull();
  });

  it('ignores invalid timestamps and future reviews in all statistics', () => {
    const result = computeRetentionAnalytics([
      review(0), review(3, new Date(now.getTime() + 1)),
      { grade: 3, reviewedAt: 'not-a-date' }, { grade: 2, reviewedAt: '' },
    ], now);
    expect(result.totalReviews).toBe(1);
    expect(result.ratings).toEqual({ again: 1, hard: 0, good: 0, easy: 0, total: 1 });
    expect(result.overallRetentionPct).toBe(0);
    expect(result.timeSlots.reduce((sum, slot) => sum + slot.count, 0)).toBe(1);
  });

  it.each([-1, 4, 1.5, NaN])('completely skips invalid grade %s', (grade) => {
    const invalid = review(grade as ReviewInput['grade']);
    const valid = [
      review(0),
      review(3, new Date(now.getTime() - 8 * DAY_MS)),
      review(2, new Date(now.getTime() - 31 * DAY_MS)),
    ];
    expect(computeRetentionAnalytics([invalid], now)).toEqual(computeRetentionAnalytics([], now));
    expect(computeRetentionAnalytics([...valid, invalid], now))
      .toEqual(computeRetentionAnalytics(valid, now));
  });

  it('assigns the same UTC timestamp to time slots in the requested time zone', () => {
    const reviews: ReviewInput[] = [{ grade: 2, reviewedAt: '2026-12-02T14:00:00.000Z' }];
    const clock = new Date('2026-12-03T00:00:00.000Z');
    const newYork = computeRetentionAnalytics(reviews, clock, 'America/New_York');
    const shanghai = computeRetentionAnalytics(reviews, clock, 'Asia/Shanghai');
    expect(newYork.timeSlots.find((slot) => slot.count > 0))
      .toMatchObject({ slot: 'morning', count: 1, retentionPct: 100 });
    expect(shanghai.timeSlots.find((slot) => slot.count > 0))
      .toMatchObject({ slot: 'evening', count: 1, retentionPct: 100 });
  });

  it('falls back to local hours for an invalid time zone', () => {
    const reviews = [...atHour(6, 5, 4), ...atHour(19, 5, 3)];
    expect(computeRetentionAnalytics(reviews, now, 'not-a-timezone'))
      .toEqual(computeRetentionAnalytics(reviews, now));
  });

  it('assigns all 24 local hours to the exact fixed buckets', () => {
    const result = computeRetentionAnalytics(Array.from({ length: 24 }, (_, hour) => (
      review(hour % 2 === 0 ? 2 : 0, new Date(2026, 11, 2, hour))
    )), now);
    expect(result.timeSlots.map(({ slot, count, retentionPct }) => ({ slot, count, retentionPct })))
      .toEqual([
        { slot: 'early_morning', count: 4, retentionPct: 50 },
        { slot: 'morning', count: 3, retentionPct: 33 },
        { slot: 'afternoon', count: 6, retentionPct: 50 },
        { slot: 'evening', count: 5, retentionPct: 60 },
        { slot: 'late_night', count: 6, retentionPct: 50 },
      ]);
    expect(result.bestTimeSlot?.slot).toBe('evening');
  });

  it('requires at least five reviews before recommending a time slot', () => {
    const result = computeRetentionAnalytics([...atHour(6, 4, 4), ...atHour(10, 5, 3)], now);
    expect(result.bestTimeSlot).toMatchObject({ slot: 'morning', count: 5, retentionPct: 60 });
    expect(computeRetentionAnalytics(atHour(6, 4, 4), now).bestTimeSlot).toBeNull();
    expect(computeRetentionAnalytics(atHour(6, 5, 5), now).bestTimeSlot?.slot).toBe('early_morning');
  });

  it('ranks retention percentage before sample count', () => {
    const result = computeRetentionAnalytics([...atHour(6, 5, 5), ...atHour(10, 10, 8)], now);
    expect(result.bestTimeSlot).toMatchObject({ slot: 'early_morning', count: 5, retentionPct: 100 });
  });

  it('breaks retention ties by larger sample count', () => {
    const result = computeRetentionAnalytics([...atHour(6, 5, 4), ...atHour(10, 10, 8)], now);
    expect(result.bestTimeSlot).toMatchObject({ slot: 'morning', count: 10, retentionPct: 80 });
  });

  it('breaks equal percentage and count ties by fixed slot order regardless of input order', () => {
    const result = computeRetentionAnalytics([
      ...atHour(23, 5, 4), ...atHour(19, 5, 4), ...atHour(6, 5, 4),
    ], now);
    expect(result.bestTimeSlot).toMatchObject({ slot: 'early_morning', count: 5, retentionPct: 80 });
  });

  it('can recommend a qualifying zero-retention slot', () => {
    const result = computeRetentionAnalytics(atHour(23, 5, 0), now);
    expect(result.bestTimeSlot).toMatchObject({ slot: 'late_night', count: 5, retentionPct: 0 });
  });

  it('preserves frozen input records and the supplied clock (A36)', () => {
    const reviews = Object.freeze(atHour(6, 5, 4).map((item) => Object.freeze(item)));
    const before = structuredClone(reviews);
    const clock = Object.freeze(new Date(now));
    const clockBefore = clock.getTime();
    const first = computeRetentionAnalytics(reviews, clock);
    expect(computeRetentionAnalytics(reviews, clock)).toEqual(first);
    expect(reviews).toEqual(before);
    expect(clock.getTime()).toBe(clockBefore);
  });

  it('supports an omitted clock for historical reviews', () => {
    expect(computeRetentionAnalytics([review(3, new Date(2000, 0, 1, 10))]).totalReviews).toBe(1);
  });
});
