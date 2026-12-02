import type { ReviewRecord } from './types';

export type RatingBreakdown = {
  again: number;
  hard: number;
  good: number;
  easy: number;
  total: number;
};
export type TimeSlotKey = 'early_morning' | 'morning' | 'afternoon' | 'evening' | 'late_night';
export type TimeSlotStats = {
  slot: TimeSlotKey;
  label: string;
  count: number;
  retentionPct: number;
};
export type RetentionAnalytics = {
  totalReviews: number;
  overallRetentionPct: number | null;
  recent7dRetentionPct: number | null;
  recent30dRetentionPct: number | null;
  ratings: RatingBreakdown;
  timeSlots: TimeSlotStats[];
  bestTimeSlot: TimeSlotStats | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SLOTS: ReadonlyArray<{ slot: TimeSlotKey; label: string }> = [
  { slot: 'early_morning', label: '清晨（05–08 时）' },
  { slot: 'morning', label: '上午（09–11 时）' },
  { slot: 'afternoon', label: '下午（12–17 时）' },
  { slot: 'evening', label: '晚间（18–22 时）' },
  { slot: 'late_night', label: '深夜（23–04 时）' },
];
const GRADE_KEYS = ['again', 'hard', 'good', 'easy'] as const;

function slotIndex(hour: number): number {
  if (hour >= 5 && hour <= 8) return 0;
  if (hour >= 9 && hour <= 11) return 1;
  if (hour >= 12 && hour <= 17) return 2;
  if (hour >= 18 && hour <= 22) return 3;
  return 4;
}

function percentage(retained: number, total: number): number | null {
  return total === 0 ? null : Math.round(retained / total * 100);
}

export function computeRetentionAnalytics(
  reviews: ReadonlyArray<Pick<ReviewRecord, 'grade' | 'reviewedAt'>>,
  now: Date = new Date(),
  timeZone?: string,
): RetentionAnalytics {
  const nowMs = now.getTime();
  let hourFormatter: Intl.DateTimeFormat | undefined;
  if (timeZone) {
    try {
      hourFormatter = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' });
    } catch {
      // Invalid time zones use the device's local hour.
    }
  }
  const ratings: RatingBreakdown = { again: 0, hard: 0, good: 0, easy: 0, total: 0 };
  const timeSlots = SLOTS.map((slot) => ({ ...slot, count: 0, retentionPct: 0 }));
  const retainedBySlot = SLOTS.map(() => 0);
  let recent7Count = 0;
  let recent7Retained = 0;
  let recent30Count = 0;
  let recent30Retained = 0;

  for (const review of reviews) {
    if (!Number.isInteger(review.grade) || review.grade < 0 || review.grade > 3) continue;
    const date = new Date(review.reviewedAt);
    const reviewedMs = date.getTime();
    if (!Number.isFinite(reviewedMs) || !Number.isFinite(nowMs) || reviewedMs > nowMs) continue;
    ratings[GRADE_KEYS[review.grade]] += 1;
    ratings.total += 1;
    const retained = review.grade >= 2 ? 1 : 0;
    const age = nowMs - reviewedMs;
    if (age <= 7 * DAY_MS) {
      recent7Count += 1;
      recent7Retained += retained;
    }
    if (age <= 30 * DAY_MS) {
      recent30Count += 1;
      recent30Retained += retained;
    }
    let hour = date.getHours();
    if (hourFormatter) {
      try {
        const formattedHour = Number(hourFormatter.format(date));
        hour = formattedHour === 24 ? 0 : formattedHour;
      } catch {
        // Keep the device's local hour when formatting is unavailable.
      }
    }
    const index = slotIndex(hour);
    timeSlots[index].count += 1;
    retainedBySlot[index] += retained;
  }

  let bestTimeSlot: TimeSlotStats | null = null;
  for (const [index, slot] of timeSlots.entries()) {
    slot.retentionPct = percentage(retainedBySlot[index], slot.count) ?? 0;
    if (slot.count >= 5 && (bestTimeSlot === null
      || slot.retentionPct > bestTimeSlot.retentionPct
      || (slot.retentionPct === bestTimeSlot.retentionPct && slot.count > bestTimeSlot.count))) {
      bestTimeSlot = slot;
    }
  }

  return {
    totalReviews: ratings.total,
    overallRetentionPct: percentage(ratings.good + ratings.easy, ratings.total),
    recent7dRetentionPct: percentage(recent7Retained, recent7Count),
    recent30dRetentionPct: percentage(recent30Retained, recent30Count),
    ratings,
    timeSlots,
    bestTimeSlot,
  };
}
