import { clampDailyNew, clampDailyReview, NEW_LIMIT_RANGE } from './scheduler';

export const CATCHUP_RESTORE_STORAGE_KEY = 'fold.catchupRestore.v1';

export type CatchupTargetDays = 3 | 5 | 7;

export interface CatchupPlan {
  needed: boolean;
  overdueCount: number;
  targetDays: CatchupTargetDays;
  recommendedDailyNew: number;
  recommendedDailyReview: number;
  extraPerDay: number;
  estimatedDaysAtCurrentLimit: number | null;
  headline: string;
  detail: string;
}

export interface CatchupRestoreSnapshot {
  previousDailyNew: number;
  previousDailyReview: number;
  appliedAt: string;
  targetDays: CatchupTargetDays;
}

type CatchupStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);

function normalizeTargetDays(value: unknown): CatchupTargetDays {
  return value === 3 || value === 7 ? value : 5;
}

function resolveStorage(storage?: CatchupStorage | null): CatchupStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) &&
    !Object.keys(value).some((key) => forbiddenKeys.has(key));
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  const datePart = value.slice(0, 10);
  try {
    return Number.isFinite(Date.parse(value)) &&
      new Date(`${datePart}T00:00:00.000Z`).toISOString().slice(0, 10) === datePart;
  } catch {
    return false;
  }
}

function normalizeSnapshot(value: unknown): CatchupRestoreSnapshot | null {
  if (!isRecord(value) ||
    typeof value.previousDailyNew !== 'number' || !Number.isFinite(value.previousDailyNew) || value.previousDailyNew <= 0 ||
    typeof value.previousDailyReview !== 'number' || !Number.isFinite(value.previousDailyReview) || value.previousDailyReview <= 0 ||
    !isValidIsoDate(value.appliedAt) ||
    (value.targetDays !== 3 && value.targetDays !== 5 && value.targetDays !== 7)) return null;

  return {
    previousDailyNew: clampDailyNew(value.previousDailyNew),
    previousDailyReview: clampDailyReview(value.previousDailyReview),
    appliedAt: value.appliedAt,
    targetDays: value.targetDays,
  };
}

export function computeCatchupPlan(input: {
  overdueCount: number;
  currentDailyNew: number;
  currentDailyReview: number;
  targetDays?: CatchupTargetDays;
}): CatchupPlan {
  const overdueCount = Number.isFinite(input.overdueCount)
    ? Math.max(0, Math.trunc(input.overdueCount))
    : 0;
  const currentDailyNew = clampDailyNew(input.currentDailyNew);
  const currentDailyReview = clampDailyReview(input.currentDailyReview);
  const targetDays = normalizeTargetDays(input.targetDays);
  const needed = overdueCount >= 10;
  const extraPerDay = overdueCount > 0 ? Math.ceil(overdueCount / targetDays) : 0;
  const recommendedDailyNew = needed
    ? clampDailyNew(Math.min(currentDailyNew, NEW_LIMIT_RANGE[0]))
    : currentDailyNew;
  const recommendedDailyReview = needed
    ? clampDailyReview(Math.max(currentDailyReview, extraPerDay + 10))
    : currentDailyReview;
  const estimatedDaysAtCurrentLimit = currentDailyReview > 0 && overdueCount > 0
    ? Math.ceil(overdueCount / currentDailyReview)
    : overdueCount === 0 ? 0 : null;

  return {
    needed,
    overdueCount,
    targetDays,
    recommendedDailyNew,
    recommendedDailyReview,
    extraPerDay,
    estimatedDaysAtCurrentLimit,
    headline: needed ? `建议在 ${targetDays} 天内清理 ${overdueCount} 个逾期项目` : '暂不需要追赶计划',
    detail: needed
      ? `追赶期间将每日新卡暂降至 ${NEW_LIMIT_RANGE[0]} 张，每日复习提高到 ${recommendedDailyReview} 张。`
      : `当前有 ${overdueCount} 个逾期项目；达到 10 个时再启动追赶计划。`,
  };
}

export function loadCatchupRestore(storage?: CatchupStorage | null): CatchupRestoreSnapshot | null {
  try {
    const raw = resolveStorage(storage)?.getItem(CATCHUP_RESTORE_STORAGE_KEY);
    if (!raw) return null;
    return normalizeSnapshot(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function saveCatchupRestore(snapshot: CatchupRestoreSnapshot, storage?: CatchupStorage | null): void {
  try {
    const normalized = normalizeSnapshot(snapshot);
    if (normalized) resolveStorage(storage)?.setItem(CATCHUP_RESTORE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage may be unavailable or full; the caller can continue with in-memory settings.
  }
}

export function clearCatchupRestore(storage?: CatchupStorage | null): void {
  try {
    resolveStorage(storage)?.removeItem(CATCHUP_RESTORE_STORAGE_KEY);
  } catch {
    // A failed cleanup must not interrupt the caller's settings flow.
  }
}
