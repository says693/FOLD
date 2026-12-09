export const WEEKLY_GOAL_STORAGE_KEY = 'fold.weeklyGoal.v1';
export const DEFAULT_WEEKLY_GOAL_DAYS = 5;
export const WEEKLY_GOAL_RANGE = [3, 7] as const;

export interface WeeklyGoalProgress {
  activeDays: number;
  targetDays: number;
  remainingDays: number;
  pct: number;
  achieved: boolean;
  statusLabel: string;
}

export function clampWeeklyGoalDays(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WEEKLY_GOAL_DAYS;
  return Math.min(WEEKLY_GOAL_RANGE[1], Math.max(WEEKLY_GOAL_RANGE[0], Math.floor(value)));
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadWeeklyGoalTarget(storage: Pick<Storage, 'getItem'> | null = getDefaultStorage()): number {
  try {
    const raw = storage?.getItem(WEEKLY_GOAL_STORAGE_KEY);
    if (!raw?.trim()) return DEFAULT_WEEKLY_GOAL_DAYS;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      parsed = raw;
    }
    if (typeof parsed === 'number') return clampWeeklyGoalDays(parsed);
    if (typeof parsed === 'string' && parsed.trim()) return clampWeeklyGoalDays(Number(parsed));
  } catch {
    return DEFAULT_WEEKLY_GOAL_DAYS;
  }
  return DEFAULT_WEEKLY_GOAL_DAYS;
}

export function saveWeeklyGoalTarget(
  days: number,
  storage: Pick<Storage, 'setItem'> | null = getDefaultStorage(),
): number {
  const target = clampWeeklyGoalDays(days);
  try {
    storage?.setItem(WEEKLY_GOAL_STORAGE_KEY, JSON.stringify(target));
  } catch {
    // Storage may be unavailable or full; retain the normalized in-memory target.
  }
  return target;
}

export function computeWeeklyGoalProgress(
  days: ReadonlyArray<{ date: string; reviews: number }>,
  targetDays = DEFAULT_WEEKLY_GOAL_DAYS,
): WeeklyGoalProgress {
  const target = clampWeeklyGoalDays(targetDays);
  const totals = new Map<string, number>();
  for (const { date, reviews } of days) {
    const key = date.trim();
    if (!key) continue;
    const count = Number.isFinite(reviews) && reviews > 0 ? reviews : 0;
    totals.set(key, (totals.get(key) ?? 0) + count);
  }
  const activeDays = Array.from(totals.values()).slice(-7).filter((reviews) => reviews > 0).length;
  const remainingDays = Math.max(0, target - activeDays);
  const achieved = activeDays >= target;
  return {
    activeDays,
    targetDays: target,
    remainingDays,
    pct: Math.min(100, Math.round((activeDays / target) * 100)),
    achieved,
    statusLabel: achieved
      ? `本周已完成 ${activeDays}/${target} 天学习目标`
      : `本周已学习 ${activeDays}/${target} 天，还差 ${remainingDays} 天`,
  };
}
