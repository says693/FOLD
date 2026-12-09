import {
  DomainError,
  type ConceptRecord,
  type QueueStats,
  type IntervalPreviews,
  type ReviewGrade,
  type ScheduleStateName,
  type SchedulerId,
} from './types';

export const SCHEDULER_ID: SchedulerId = 'fold-sm2e-1';
export const DEFAULT_DAILY_NEW = 10;
export const DEFAULT_DAILY_REVIEW = 50;
export const NEW_LIMIT_RANGE = [1, 200] as const;
export const REVIEW_LIMIT_RANGE = [1, 500] as const;
export const DEFAULT_TIMEZONE = 'Asia/Shanghai';

export interface ScheduleState {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  state: ScheduleStateName;
  dueOn: string | null;
}

export interface ScheduleOutcome {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  state: ScheduleStateName;
  dueOn: string;
}

export type { IntervalPreview, IntervalPreviews } from './types';

export function formatIntervalLabel(intervalDays: number, state: ScheduleStateName): string {
  if (intervalDays <= 0) return '今天';
  if (intervalDays === 1) return state === 'relearning' ? '明天重学' : '1 天后';
  if (intervalDays < 30) return `${intervalDays} 天后`;
  if (intervalDays < 365) {
    const months = Math.round((intervalDays / 30) * 10) / 10;
    return `${months} 个月后`;
  }
  const years = Math.round((intervalDays / 365) * 10) / 10;
  return `${years} 年后`;
}

export function clampDailyNew(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DAILY_NEW;
  return Math.max(NEW_LIMIT_RANGE[0], Math.min(NEW_LIMIT_RANGE[1], Math.round(value)));
}

export function clampDailyReview(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DAILY_REVIEW;
  return Math.max(REVIEW_LIMIT_RANGE[0], Math.min(REVIEW_LIMIT_RANGE[1], Math.round(value)));
}

export function isValidTimezone(timezone: string): boolean {
  const trimmed = timezone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(timezone?: string | null): string {
  const trimmed = timezone?.trim();
  if (trimmed && isValidTimezone(trimmed)) {
    return trimmed;
  }
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected && isValidTimezone(detected)) {
      return detected;
    }
  } catch {
    // ignore and fall back
  }
  return DEFAULT_TIMEZONE;
}

export function getLocalDateKey(timezone: string, now = new Date()): string {
  const tz = isValidTimezone(timezone) ? timezone.trim() : resolveTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(isoDate: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new DomainError('bad_date', `无效日期格式：${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new DomainError('bad_date', `无效日历日期：${isoDate}`);
  }
  return { year, month, day };
}

export function addDaysIso(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const target = new Date(Date.UTC(year, month - 1, day + Math.trunc(days)));
  const y = String(target.getUTCFullYear()).padStart(4, '0');
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86400000);
}

export function nextDueLabel(dueIso: string, todayIso: string): string {
  const days = diffDaysIso(todayIso, dueIso);
  if (days <= 0) return '今天到期';
  if (days === 1) return '明天到期';
  if (days === 2) return '后天到期';
  return `${days} 天后到期`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function defaultScheduleState(): ScheduleState {
  return {
    ease: 2.5,
    intervalDays: 0,
    reps: 0,
    lapses: 0,
    state: 'new',
    dueOn: null,
  };
}

/**
 * Pure fold-sm2e-1 scheduling transition matching scheduler.rs:31-90.
 * Grade 0 resets reps to 0, increments lapses, sets state='relearning' and dueOn=today+1.
 */
export function applyGrade(
  before: ScheduleState,
  grade: number,
  todayIso: string,
): ScheduleOutcome {
  if (!Number.isInteger(grade) || grade < 0 || grade > 3) {
    throw new DomainError('bad_grade', '评级必须是 0–3。');
  }

  let ease = Math.max(1.3, Math.min(3.0, before.ease));
  let interval = before.intervalDays;
  let reps = before.reps;
  let lapses = before.lapses;
  let state: ScheduleStateName;

  if (grade === 0) {
    reps = 0;
    lapses += 1;
    interval = 1;
    ease = round2(Math.max(1.3, ease - 0.2));
    state = 'relearning';
  } else {
    reps += 1;
    if (reps === 1) {
      interval = 1;
    } else if (reps === 2) {
      // Second step is 3 days, but never shorter than an interval the card already earned
      // (e.g. after an "easy" first step). For the usual 1-day first step this is exactly 3.
      interval = Math.max(3, Math.round(Math.max(1, interval) * ease));
    } else {
      interval = Math.round(Math.max(1, interval) * ease);
    }

    if (grade === 1) {
      interval = Math.max(1, Math.round(interval * 0.6));
      ease = round2(Math.max(1.3, ease - 0.15));
    } else if (grade === 3) {
      // "Easy" must always beat "good": on the first step round(1 * 1.3) would collapse to 1 day,
      // making all four buttons schedule tomorrow. Jump straight to the second-step length instead.
      const base = interval;
      interval = reps === 1 ? 3 : Math.max(base + 1, Math.round(base * 1.3));
      ease = round2(Math.min(3.0, ease + 0.1));
    } else {
      ease = round2(Math.max(1.3, Math.min(3.0, ease)));
    }

    interval = Math.max(1, Math.min(365, interval));
    state = 'review';
  }

  return {
    ease,
    intervalDays: interval,
    reps,
    lapses,
    state,
    dueOn: addDaysIso(todayIso, interval),
  };
}

export function previewScheduleGrades(
  current: ScheduleState,
  localDate: string,
): IntervalPreviews {
  return [0, 1, 2, 3].reduce((previews, grade) => {
    const outcome = applyGrade(current, grade, localDate);
    previews[grade as ReviewGrade] = {
      intervalDays: outcome.intervalDays,
      dueOn: outcome.dueOn,
      state: outcome.state,
      label: formatIntervalLabel(outcome.intervalDays, outcome.state),
    };
    return previews;
  }, {} as IntervalPreviews);
}

export function isValidGrade(grade: number): grade is ReviewGrade {
  return grade === 0 || grade === 1 || grade === 2 || grade === 3;
}

/**
 * Canonical predicate preventing `relearning` (reps=0, lapses>0) from dropping back to `new`.
 */
export function isNewConcept(
  concept: Pick<ConceptRecord, 'state' | 'reps' | 'lapses' | 'dueOn'>,
): boolean {
  return (
    concept.state === 'new' &&
    concept.reps === 0 &&
    concept.lapses === 0 &&
    concept.dueOn === null
  );
}

export function isScheduledConcept(
  concept: Pick<ConceptRecord, 'state' | 'reps' | 'lapses' | 'dueOn'>,
): boolean {
  return !isNewConcept(concept);
}

export function isDueReviewConcept(
  concept: Pick<ConceptRecord, 'state' | 'reps' | 'lapses' | 'dueOn'>,
  todayIso: string,
): boolean {
  return isScheduledConcept(concept) && concept.dueOn !== null && concept.dueOn <= todayIso;
}

export interface QueueCandidate {
  concept: ConceptRecord;
  kind: 'review' | 'new';
  abandonedTodayCount: number;
}

export interface QueueStatsInput {
  dueCount: number;
  newAvailable: number;
  reviewServedToday: number;
  newServedToday: number;
  reviewLimit: number;
  newLimit: number;
  openReviewToday: number;
  completedToday: number;
  blockedCount: number;
}

export function computeQueueStats(input: QueueStatsInput): QueueStats {
  const reviewLimit = clampDailyReview(input.reviewLimit);
  const newLimit = clampDailyNew(input.newLimit);
  const reviewRemaining = Math.max(0, reviewLimit - input.reviewServedToday);
  const newRemaining = Math.max(0, newLimit - input.newServedToday);
  const backlog = Math.max(0, input.dueCount - input.openReviewToday - reviewRemaining);
  return {
    dueCount: input.dueCount,
    newAvailable: input.newAvailable,
    reviewServedToday: input.reviewServedToday,
    newServedToday: input.newServedToday,
    reviewLimit,
    newLimit,
    reviewRemaining,
    newRemaining,
    completedToday: input.completedToday,
    backlog,
    blockedCount: input.blockedCount,
  };
}

/**
 * Prioritizes due reviews up to reviewRemaining before serving new concepts up to newRemaining.
 * Within each pool, rotates away from concepts abandoned today, then sorts by dueOn/createdAt ASC.
 */
export function selectNextCandidate(
  candidates: QueueCandidate[],
  stats: Pick<QueueStats, 'reviewRemaining' | 'newRemaining'>,
): QueueCandidate | null {
  if (stats.reviewRemaining > 0) {
    const reviews = candidates
      .filter((c) => c.kind === 'review')
      .sort((a, b) => {
        if (a.abandonedTodayCount !== b.abandonedTodayCount) {
          return a.abandonedTodayCount - b.abandonedTodayCount;
        }
        const dueA = a.concept.dueOn ?? '';
        const dueB = b.concept.dueOn ?? '';
        if (dueA !== dueB) return dueA.localeCompare(dueB);
        return a.concept.createdAt.localeCompare(b.concept.createdAt);
      });
    if (reviews.length > 0) return reviews[0];
  }

  if (stats.newRemaining > 0) {
    const news = candidates
      .filter((c) => c.kind === 'new')
      .sort((a, b) => {
        if (a.abandonedTodayCount !== b.abandonedTodayCount) {
          return a.abandonedTodayCount - b.abandonedTodayCount;
        }
        return a.concept.createdAt.localeCompare(b.concept.createdAt);
      });
    if (news.length > 0) return news[0];
  }

  return null;
}
