import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BACKUP_GUARD_STORAGE_KEY,
  clearBackupGuardState,
  evaluateBackupReminder,
  loadBackupGuardState,
  recordBackupExport,
  saveBackupGuardState,
  snoozeBackupReminder,
} from './backup-guard';
import type { BackupGuardState } from './backup-guard';

class MemoryStorage {
  private values = new Map<string, string>();
  failReads = false;
  failWrites = false;
  failRemoves = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error('read denied');
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota exceeded');
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failRemoves) throw new Error('remove denied');
    this.values.delete(key);
  }
}

const now = new Date('2026-06-01T12:00:00.000Z');
const emptyState: BackupGuardState = {
  lastExportedAt: null,
  lastExportedCards: 0,
  snoozedUntil: null,
};

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('backup guard storage', () => {
  it('loads and saves normalized state through localStorage', () => {
    expect(BACKUP_GUARD_STORAGE_KEY).toBe('fold.backupGuard.v1');
    expect(saveBackupGuardState({
      lastExportedAt: now.toISOString(), lastExportedCards: 12.8, snoozedUntil: null,
    })).toEqual({ lastExportedAt: now.toISOString(), lastExportedCards: 12, snoozedUntil: null });
    expect(storage.getItem(BACKUP_GUARD_STORAGE_KEY)).toBe(JSON.stringify({
      lastExportedAt: now.toISOString(), lastExportedCards: 12, snoozedUntil: null,
    }));
    expect(loadBackupGuardState()).toEqual({
      lastExportedAt: now.toISOString(), lastExportedCards: 12, snoozedUntil: null,
    });
  });

  it('returns fresh empty state for missing, malformed, array, and prototype-polluted data', () => {
    expect(loadBackupGuardState()).toEqual(emptyState);
    storage.setItem(BACKUP_GUARD_STORAGE_KEY, '{bad JSON');
    expect(loadBackupGuardState()).toEqual(emptyState);
    storage.setItem(BACKUP_GUARD_STORAGE_KEY, '[]');
    expect(loadBackupGuardState()).toEqual(emptyState);
    storage.setItem(BACKUP_GUARD_STORAGE_KEY, '{"lastExportedAt":"2026-01-01","lastExportedCards":3,"__proto__":{"polluted":true}}');
    expect(loadBackupGuardState()).toEqual(emptyState);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('sanitizes stored counts and invalid fields', () => {
    storage.setItem(BACKUP_GUARD_STORAGE_KEY, JSON.stringify({
      lastExportedAt: 12,
      lastExportedCards: -4.7,
      snoozedUntil: 'tomorrow',
    }));
    expect(loadBackupGuardState()).toEqual({ lastExportedAt: null, lastExportedCards: 0, snoozedUntil: 'tomorrow' });
  });

  it('records an export, clamps its count, and clears a snooze', () => {
    saveBackupGuardState({ lastExportedAt: null, lastExportedCards: 0, snoozedUntil: '2026-06-08T12:00:00.000Z' });
    expect(recordBackupExport(-4, now)).toEqual({
      lastExportedAt: now.toISOString(), lastExportedCards: 0, snoozedUntil: null,
    });
    expect(recordBackupExport(8.9, now)).toMatchObject({ lastExportedCards: 8 });
  });

  it('snoozes for seven days by default and clamps the requested duration', () => {
    expect(snoozeBackupReminder(undefined, now)).toMatchObject({
      snoozedUntil: '2026-06-08T12:00:00.000Z',
    });
    expect(snoozeBackupReminder(0, now).snoozedUntil).toBe('2026-06-02T12:00:00.000Z');
    expect(snoozeBackupReminder(150.6, now).snoozedUntil).toBe('2026-08-30T12:00:00.000Z');
    expect(snoozeBackupReminder(Number.NaN, now).snoozedUntil).toBe('2026-06-08T12:00:00.000Z');
  });

  it('clears state and tolerates disabled, unavailable, and failing storage', () => {
    saveBackupGuardState({ lastExportedAt: now.toISOString(), lastExportedCards: 3, snoozedUntil: null });
    clearBackupGuardState();
    expect(loadBackupGuardState()).toEqual(emptyState);
    expect(loadBackupGuardState(null)).toEqual(emptyState);
    expect(saveBackupGuardState(emptyState, null)).toEqual(emptyState);
    clearBackupGuardState(null);

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('storage unavailable'); },
    });
    expect(loadBackupGuardState()).toEqual(emptyState);
    expect(saveBackupGuardState(emptyState)).toEqual(emptyState);
    expect(() => clearBackupGuardState()).not.toThrow();

    vi.stubGlobal('localStorage', storage);
    storage.failReads = true;
    storage.failWrites = true;
    storage.failRemoves = true;
    expect(loadBackupGuardState()).toEqual(emptyState);
    expect(saveBackupGuardState(emptyState)).toEqual(emptyState);
    expect(() => clearBackupGuardState()).not.toThrow();
  });
});

describe('evaluateBackupReminder', () => {
  const evaluate = (overrides: Partial<Parameters<typeof evaluateBackupReminder>[0]> = {}) =>
    evaluateBackupReminder({ activeCards: 20, totalReviews: 40, state: emptyState, now, ...overrides });

  it('keeps a new user quiet and sanitizes all counters', () => {
    expect(evaluate({ activeCards: 14, totalReviews: 29 })).toMatchObject({
      shouldRemind: false, reason: null, level: 'info', title: '', detail: '',
      daysSinceBackup: null, cardsAddedSinceBackup: 14,
    });
    expect(evaluate({ activeCards: Number.NaN, totalReviews: -1 })).toMatchObject({
      shouldRemind: false, daysSinceBackup: null, cardsAddedSinceBackup: 0,
    });
    expect(evaluate({ activeCards: 15, totalReviews: 30 })).toMatchObject({
      shouldRemind: true, reason: 'never_exported',
    });
  });

  it('reminds when never exported and raises urgency at the boundary', () => {
    expect(evaluate()).toMatchObject({ shouldRemind: true, reason: 'never_exported', level: 'info' });
    expect(evaluate({ activeCards: 50 })).toMatchObject({ reason: 'never_exported', level: 'warn' });
    expect(evaluate({ activeCards: 15, totalReviews: 100 })).toMatchObject({ reason: 'never_exported', level: 'warn' });
    expect(evaluate({ state: { ...emptyState, lastExportedAt: 'not a date' } }))
      .toMatchObject({ shouldRemind: true, reason: 'never_exported', daysSinceBackup: null });
    expect(evaluate().title.length).toBeGreaterThan(0);
    expect(evaluate().detail.length).toBeGreaterThan(0);
  });

  it('reminds for stale backups from day 14 and warns from day 30', () => {
    expect(evaluate({ state: { ...emptyState, lastExportedAt: '2026-05-18T12:00:00.000Z' } }))
      .toMatchObject({ shouldRemind: true, reason: 'stale_backup', level: 'info', daysSinceBackup: 14 });
    expect(evaluate({ state: { ...emptyState, lastExportedAt: '2026-05-02T12:00:00.000Z' } }))
      .toMatchObject({ reason: 'stale_backup', level: 'warn', daysSinceBackup: 30 });
  });

  it('allows a valid slightly future export date and calculates added cards', () => {
    expect(evaluate({
      state: { lastExportedAt: '2026-06-02T12:00:00.000Z', lastExportedCards: 20, snoozedUntil: null },
      activeCards: 44,
    })).toMatchObject({ daysSinceBackup: 0, cardsAddedSinceBackup: 24, shouldRemind: false });
  });

  it('treats implausibly future exports as never exported', () => {
    expect(evaluate({
      state: { ...emptyState, lastExportedAt: '2099-01-01T00:00:00.000Z' },
      activeCards: 20,
    })).toMatchObject({
      shouldRemind: true, reason: 'never_exported', daysSinceBackup: null, cardsAddedSinceBackup: 20,
    });
  });

  it('reminds at 25 cards added after the last export', () => {
    const status = evaluate({
      activeCards: 45,
      state: { lastExportedAt: now.toISOString(), lastExportedCards: 20, snoozedUntil: null },
    });
    expect(status).toMatchObject({
      shouldRemind: true, reason: 'many_new_cards', level: 'info', daysSinceBackup: 0, cardsAddedSinceBackup: 25,
    });
    expect(status.title).toBeTruthy();
    expect(status.detail).toContain('25');
  });

  it('honors an active snooze, ignores expired snoozes, and gives stale backups priority', () => {
    const recentExport: BackupGuardState = {
      lastExportedAt: now.toISOString(), lastExportedCards: 10,
      snoozedUntil: '2026-06-01T12:00:00.001Z',
    };
    expect(evaluate({ state: recentExport, activeCards: 50 })).toMatchObject({ shouldRemind: false, reason: null });
    expect(evaluate({
      state: { ...recentExport, snoozedUntil: now.toISOString() }, activeCards: 50,
    })).toMatchObject({ shouldRemind: true, reason: 'many_new_cards' });
    expect(evaluate({
      state: { ...recentExport, snoozedUntil: null, lastExportedAt: '2026-05-01T12:00:00.000Z' },
      activeCards: 50,
    })).toMatchObject({ reason: 'stale_backup', daysSinceBackup: 31 });
  });

  it('ignores snoozes beyond the supported 90-day horizon', () => {
    expect(evaluate({
      state: {
        lastExportedAt: now.toISOString(), lastExportedCards: 10,
        snoozedUntil: '2099-01-01T00:00:00.000Z',
      },
      activeCards: 50,
    })).toMatchObject({ shouldRemind: true, reason: 'many_new_cards' });
  });
});
