import { DomainError, type PracticeScope } from './types';

export const MAX_CRAM_PRESETS = 12;
const CRAM_PRESETS_STORAGE_NAMESPACE = 'fold.cramPresets';
export const CRAM_PRESETS_STORAGE_KEY = `${CRAM_PRESETS_STORAGE_NAMESPACE}.v1`;

export type CramPresetMode = 'recall' | 'quiz';

export interface CramPreset {
  id: string;
  name: string;
  scope: PracticeScope;
  mode: CramPresetMode;
  createdAt: string;
}

type CramPresetInput = {
  name: string;
  scope: PracticeScope;
  mode: CramPresetMode;
};

const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const scopeKinds = new Set<PracticeScope['kind']>(['all', 'weak', 'source', 'tag']);

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return !Object.keys(value).some((key) => forbiddenKeys.has(key));
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return Array.from(value.trim().replace(/\s+/gu, ' ')).slice(0, 40).join('');
}

function normalizeScope(value: unknown): PracticeScope {
  if (!isRecord(value) || !scopeKinds.has(value.kind as PracticeScope['kind'])) {
    throw new DomainError('preset_scope_invalid', '预设范围无效。');
  }

  const scope: PracticeScope = {
    kind: value.kind as PracticeScope['kind'],
    shuffle: value.shuffle === true,
  };

  if (scope.kind === 'source') {
    if (typeof value.sourceId !== 'string' || !value.sourceId.trim()) {
      throw new DomainError('preset_scope_invalid', '来源范围需要有效的来源。');
    }
    scope.sourceId = value.sourceId.trim();
  }
  if (scope.kind === 'tag') {
    if (typeof value.tag !== 'string' || !value.tag.trim()) {
      throw new DomainError('preset_scope_invalid', '标签范围需要有效的标签。');
    }
    scope.tag = value.tag.trim().replace(/\s+/gu, ' ');
  }
  return scope;
}

function normalizeRecord(value: unknown): CramPreset | null {
  if (!isRecord(value)) return null;
  const name = normalizeName(value.name);
  if (
    !name ||
    typeof value.id !== 'string' || !value.id.trim() ||
    typeof value.createdAt !== 'string' || !value.createdAt.trim() ||
    (value.mode !== 'recall' && value.mode !== 'quiz')
  ) {
    return null;
  }

  try {
    return {
      id: value.id.trim(),
      name,
      scope: normalizeScope(value.scope),
      mode: value.mode,
      createdAt: value.createdAt,
    };
  } catch {
    return null;
  }
}

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function readPresets(): CramPreset[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CRAM_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    return parsed
      .map(normalizeRecord)
      .filter((preset): preset is CramPreset => preset !== null)
      .filter((preset) => {
        const nameKey = preset.name.toLowerCase();
        if (seenIds.has(preset.id) || seenNames.has(nameKey)) return false;
        seenIds.add(preset.id);
        seenNames.add(nameKey);
        return true;
      })
      .slice(0, MAX_CRAM_PRESETS);
  } catch {
    return [];
  }
}

function writePresets(presets: CramPreset[]): void {
  try {
    getStorage()?.setItem(CRAM_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Storage may be unavailable or full; callers still receive the in-memory result.
  }
}

function makeId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Use the local fallback in environments that restrict crypto access.
  }
  return `cram_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

export function loadCramPresets(): CramPreset[] {
  return readPresets();
}

export function saveCramPreset(input: CramPresetInput): CramPreset[] {
  const name = normalizeName(input?.name);
  if (!name) {
    throw new DomainError('preset_name_empty', '预设名称不能为空。');
  }
  if (input.mode !== 'recall' && input.mode !== 'quiz') {
    throw new DomainError('preset_mode_invalid', '预设模式无效。');
  }
  const scope = normalizeScope(input.scope);
  const current = readPresets();
  const preset: CramPreset = {
    id: makeId(),
    name,
    scope,
    mode: input.mode,
    createdAt: new Date().toISOString(),
  };
  const next = [
    preset,
    ...current.filter((item) => item.name.toLowerCase() !== name.toLowerCase()),
  ].slice(0, MAX_CRAM_PRESETS);
  writePresets(next);
  return next;
}

export function deleteCramPreset(id: string): CramPreset[] {
  const next = readPresets().filter((preset) => preset.id !== id);
  writePresets(next);
  return next;
}
