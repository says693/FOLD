import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CRAM_PRESETS_STORAGE_KEY,
  MAX_CRAM_PRESETS,
  deleteCramPreset,
  loadCramPresets,
  saveCramPreset,
} from './cram-presets';
import type { PracticeScope } from './types';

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

  clear(): void {
    this.values.clear();
  }
}

let storage: MemoryStorage;

function save(name: string, scope: PracticeScope = { kind: 'all' }, mode: 'recall' | 'quiz' = 'recall') {
  return saveCramPreset({ name, scope, mode });
}

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('saved cram presets', () => {
  it('uses browser localStorage and normalizes names and scope fields', () => {
    const presets = save('  高频   复习  ', { kind: 'source', sourceId: '  src_1  ', shuffle: true }, 'quiz');
    expect(storage.getItem(CRAM_PRESETS_STORAGE_KEY)).not.toBeNull();
    expect(presets[0]).toMatchObject({
      name: '高频 复习',
      scope: { kind: 'source', sourceId: 'src_1', shuffle: true },
      mode: 'quiz',
    });
    expect(presets[0].createdAt).toBeTruthy();
    expect(loadCramPresets()).toEqual(presets);
  });

  it('trims and clamps names to 40 Unicode code points', () => {
    const preset = save(`${'🫡'.repeat(42)}   `)[0];
    expect(Array.from(preset.name)).toHaveLength(40);
  });

  it('rejects a blank name with a clear DomainError', () => {
    expect(() => save('   \n  ')).toThrowError(
      expect.objectContaining({ code: 'preset_name_empty', message: '预设名称不能为空。' }),
    );
  });

  it('deduplicates case-insensitively and moves the replacement to the front', () => {
    save('Alpha', { kind: 'all' });
    save('Beta', { kind: 'weak' });
    const updated = save(' alpha ', { kind: 'tag', tag: 'focus' }, 'quiz');
    expect(updated.map((preset) => preset.name)).toEqual(['alpha', 'Beta']);
    expect(updated[0].scope).toEqual({ kind: 'tag', tag: 'focus', shuffle: false });
    expect(updated[0].mode).toBe('quiz');
  });

  it('keeps only the newest 12 presets', () => {
    for (let i = 1; i <= MAX_CRAM_PRESETS + 2; i += 1) save(`Preset ${i}`);
    const presets = loadCramPresets();
    expect(presets).toHaveLength(MAX_CRAM_PRESETS);
    expect(presets[0].name).toBe('Preset 14');
    expect(presets.at(-1)?.name).toBe('Preset 3');
  });

  it('deduplicates stored ids before enforcing the 12-item cap', () => {
    const stored = Array.from({ length: MAX_CRAM_PRESETS + 1 }, (_, index) => ({
      id: index === 1 ? 'preset-0' : `preset-${index}`,
      name: `Preset ${index}`,
      scope: { kind: 'all' },
      mode: 'recall',
      createdAt: '2026-01-01',
    }));
    storage.setItem(CRAM_PRESETS_STORAGE_KEY, JSON.stringify(stored));

    const presets = loadCramPresets();
    expect(presets).toHaveLength(MAX_CRAM_PRESETS);
    expect(presets.filter((preset) => preset.id === 'preset-0')).toHaveLength(1);
    expect(presets.map((preset) => preset.id)).not.toContain('preset-1');
    expect(presets.at(-1)?.id).toBe('preset-12');
  });

  it('deduplicates stored names case-insensitively before enforcing the 12-item cap', () => {
    const stored = Array.from({ length: MAX_CRAM_PRESETS + 1 }, (_, index) => ({
      id: `preset-${index}`,
      name: index === 1 ? 'PRESET 0' : `Preset ${index}`,
      scope: { kind: 'all' },
      mode: 'recall',
      createdAt: '2026-01-01',
    }));
    storage.setItem(CRAM_PRESETS_STORAGE_KEY, JSON.stringify(stored));

    const presets = loadCramPresets();
    expect(presets).toHaveLength(MAX_CRAM_PRESETS);
    expect(presets.map((preset) => preset.id)).not.toContain('preset-1');
    expect(presets.at(-1)?.id).toBe('preset-12');
  });

  it('deletes a matching preset and leaves others in order', () => {
    const first = save('First')[0];
    save('Second');
    const remaining = deleteCramPreset(first.id);
    expect(remaining.map((preset) => preset.name)).toEqual(['Second']);
    expect(loadCramPresets()).toEqual(remaining);
  });

  it('returns an empty list for corrupted JSON and drops malformed records', () => {
    storage.setItem(CRAM_PRESETS_STORAGE_KEY, '{bad json');
    expect(loadCramPresets()).toEqual([]);

    storage.setItem(CRAM_PRESETS_STORAGE_KEY, JSON.stringify([
      { id: 'ok', name: '  Kept   Preset ', scope: { kind: 'all' }, mode: 'recall', createdAt: '2026-01-01' },
      { id: 'bad_scope', name: 'Bad', scope: { kind: 'other' }, mode: 'quiz', createdAt: '2026-01-01' },
      { id: 'bad_name', name: ' ', scope: { kind: 'all' }, mode: 'recall', createdAt: '2026-01-01' },
      { id: 'bad_mode', name: 'Bad Mode', scope: { kind: 'all' }, mode: 'other', createdAt: '2026-01-01' },
      JSON.parse('{"id":"proto","name":"Proto","scope":{"kind":"all","__proto__":{"polluted":true}},"mode":"quiz","createdAt":"2026-01-01"}'),
    ]));
    expect(loadCramPresets()).toEqual([
      { id: 'ok', name: 'Kept Preset', scope: { kind: 'all', shuffle: false }, mode: 'recall', createdAt: '2026-01-01' },
    ]);
  });

  it('handles unavailable localStorage, read failures, and quota errors safely', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('storage unavailable'); },
    });
    expect(loadCramPresets()).toEqual([]);
    expect(save('Memory only')).toHaveLength(1);

    vi.stubGlobal('localStorage', storage);
    storage.failReads = true;
    expect(loadCramPresets()).toEqual([]);
    storage.failReads = false;
    storage.failWrites = true;
    expect(save('Quota fallback')).toHaveLength(1);
  });
});
