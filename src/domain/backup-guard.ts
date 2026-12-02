export const BACKUP_GUARD_STORAGE_KEY = 'fold.backupGuard.v1';

const DAY_MS = 86_400_000;
const MAX_SNOOZE_MS = 90 * DAY_MS;
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const EMPTY_STATE: BackupGuardState = {
  lastExportedAt: null,
  lastExportedCards: 0,
  snoozedUntil: null,
};

type BackupGuardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface BackupGuardState {
  lastExportedAt: string | null;
  lastExportedCards: number;
  snoozedUntil: string | null;
}

export type BackupReminderReason = 'never_exported' | 'stale_backup' | 'many_new_cards';
export type BackupReminderLevel = 'info' | 'warn';

export interface BackupReminderStatus {
  shouldRemind: boolean;
  reason: BackupReminderReason | null;
  level: BackupReminderLevel;
  title: string;
  detail: string;
  daysSinceBackup: number | null;
  cardsAddedSinceBackup: number;
}

function getDefaultStorage(): BackupGuardStorage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null)
    && !Object.keys(value).some((key) => forbiddenKeys.has(key));
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function normalizeState(value: unknown): BackupGuardState {
  if (!isRecord(value)) return { ...EMPTY_STATE };
  return {
    lastExportedAt: typeof value.lastExportedAt === 'string' ? value.lastExportedAt : null,
    lastExportedCards: nonNegativeInteger(value.lastExportedCards),
    snoozedUntil: typeof value.snoozedUntil === 'string' ? value.snoozedUntil : null,
  };
}

export function loadBackupGuardState(storage: BackupGuardStorage | null = getDefaultStorage()): BackupGuardState {
  if (!storage) return { ...EMPTY_STATE };
  try {
    const raw = storage.getItem(BACKUP_GUARD_STORAGE_KEY);
    return raw ? normalizeState(JSON.parse(raw) as unknown) : { ...EMPTY_STATE };
  } catch {
    return { ...EMPTY_STATE };
  }
}

export function saveBackupGuardState(
  state: BackupGuardState,
  storage: BackupGuardStorage | null = getDefaultStorage(),
): BackupGuardState {
  const normalized = normalizeState(state);
  try {
    storage?.setItem(BACKUP_GUARD_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage may be restricted or full; keep the normalized in-memory result.
  }
  return normalized;
}

export function recordBackupExport(
  activeCards: number,
  now: Date = new Date(),
  storage: BackupGuardStorage | null = getDefaultStorage(),
): BackupGuardState {
  return saveBackupGuardState({
    ...loadBackupGuardState(storage),
    lastExportedAt: now.toISOString(),
    lastExportedCards: nonNegativeInteger(activeCards),
    snoozedUntil: null,
  }, storage);
}

export function snoozeBackupReminder(
  days = 7,
  now: Date = new Date(),
  storage: BackupGuardStorage | null = getDefaultStorage(),
): BackupGuardState {
  const safeDays = typeof days === 'number' && Number.isFinite(days)
    ? Math.min(90, Math.max(1, Math.floor(days)))
    : 7;
  return saveBackupGuardState({
    ...loadBackupGuardState(storage),
    snoozedUntil: new Date(now.getTime() + safeDays * DAY_MS).toISOString(),
  }, storage);
}

export function clearBackupGuardState(storage: BackupGuardStorage | null = getDefaultStorage()): void {
  try {
    storage?.removeItem(BACKUP_GUARD_STORAGE_KEY);
  } catch {
    // Storage may be restricted; clearing it must not disrupt the caller.
  }
}

function parsedTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function emptyReminder(
  daysSinceBackup: number | null,
  cardsAddedSinceBackup: number,
): BackupReminderStatus {
  return {
    shouldRemind: false,
    reason: null,
    level: 'info',
    title: '',
    detail: '',
    daysSinceBackup,
    cardsAddedSinceBackup,
  };
}

export function evaluateBackupReminder(input: {
  activeCards: number;
  totalReviews: number;
  state: BackupGuardState;
  now?: Date;
}): BackupReminderStatus {
  const activeCards = nonNegativeInteger(input.activeCards);
  const totalReviews = nonNegativeInteger(input.totalReviews);
  const nowMs = input.now?.getTime() ?? Date.now();
  const parsedLastExportedAt = parsedTimestamp(input.state.lastExportedAt);
  const lastExportedAt = parsedLastExportedAt !== null && parsedLastExportedAt > nowMs + DAY_MS
    ? null
    : parsedLastExportedAt;
  const daysSinceBackup = lastExportedAt === null
    ? null
    : Math.max(0, Math.floor((nowMs - lastExportedAt) / DAY_MS));
  const cardsAddedSinceBackup = lastExportedAt === null
    ? activeCards
    : Math.max(0, activeCards - nonNegativeInteger(input.state.lastExportedCards));
  const quiet = emptyReminder(daysSinceBackup, cardsAddedSinceBackup);

  if (activeCards < 15 && totalReviews < 30) return quiet;

  const snoozedUntil = parsedTimestamp(input.state.snoozedUntil);
  if (snoozedUntil !== null && snoozedUntil > nowMs && snoozedUntil <= nowMs + MAX_SNOOZE_MS) return quiet;

  if (lastExportedAt === null) {
    const level = activeCards >= 50 || totalReviews >= 100 ? 'warn' : 'info';
    return {
      ...quiet,
      shouldRemind: true,
      reason: 'never_exported',
      level,
      title: '还没有导出过备份',
      detail: level === 'warn'
        ? '已有不少学习数据，建议现在导出一份备份。'
        : '导出备份可留存当前卡片与复习记录。',
    };
  }

  if (daysSinceBackup !== null && daysSinceBackup >= 14) {
    const level = daysSinceBackup >= 30 ? 'warn' : 'info';
    return {
      ...quiet,
      shouldRemind: true,
      reason: 'stale_backup',
      level,
      title: '备份需要更新',
      detail: level === 'warn'
        ? `距上次备份已 ${daysSinceBackup} 天，建议尽快导出最新数据。`
        : `距上次备份已 ${daysSinceBackup} 天，可导出一份最新备份。`,
    };
  }

  if (cardsAddedSinceBackup >= 25) {
    return {
      ...quiet,
      shouldRemind: true,
      reason: 'many_new_cards',
      level: 'info',
      title: '新增卡片较多',
      detail: `上次备份后新增了 ${cardsAddedSinceBackup} 张卡片，可导出最新备份。`,
    };
  }

  return quiet;
}
