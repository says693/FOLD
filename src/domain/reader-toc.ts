import type { SourceBlock } from './source';

export interface TocItem {
  id: string;
  blockIndex: number;
  level: 1 | 2 | 3;
  title: string;
}

export type ReaderFontSize = 14 | 16 | 18;

const PROGRESS_KEY = 'fold.readerProgress';
const FONT_SIZE_KEY = 'fold.readerFontSize';
const MAX_PROGRESS_SOURCES = 100;
const FONT_SIZES: ReaderFontSize[] = [14, 16, 18];

function clampLevel(level: number): 1 | 2 | 3 {
  return Math.max(1, Math.min(3, Math.floor(level))) as 1 | 2 | 3;
}

function cleanHeadingTitle(title: string): string {
  return title
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
}

export function extractReaderToc(blocks: SourceBlock[]): TocItem[] {
  const items: TocItem[] = [];
  blocks.forEach((block, blockIndex) => {
    if (!block.isHeading) return;
    const rawTitle = block.heading ?? block.text;
    const hashes = /^\s*(#{1,6})\s+/.exec(rawTitle)?.[1].length;
    const explicitLevel = (block as SourceBlock & { level?: unknown }).level;
    const level = hashes ?? (typeof explicitLevel === 'number' && Number.isFinite(explicitLevel) ? explicitLevel : 1);
    const title = cleanHeadingTitle(rawTitle);
    if (!title) return;
    items.push({ id: `toc-${blockIndex}`, blockIndex, level: clampLevel(level), title });
  });
  return items;
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function readProgressMap(storage: Storage): Record<string, number> {
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const progress: Record<string, number> = {};
    for (const [sourceId, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        progress[sourceId] = Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000;
      }
    }
    return progress;
  } catch {
    return {};
  }
}

export function loadReaderProgress(sourceId: string): number {
  const storage = getLocalStorage();
  if (!storage) return 0;
  return readProgressMap(storage)[sourceId] ?? 0;
}

export function saveReaderProgress(sourceId: string, ratio: number): void {
  const storage = getLocalStorage();
  if (!storage || !Number.isFinite(ratio)) return;
  const progress = readProgressMap(storage);
  delete progress[sourceId];
  progress[sourceId] = Math.round(Math.max(0, Math.min(1, ratio)) * 1000) / 1000;
  const recent = Object.entries(progress).slice(-MAX_PROGRESS_SOURCES);
  try {
    storage.setItem(PROGRESS_KEY, JSON.stringify(Object.fromEntries(recent)));
  } catch {
    // Storage can be blocked or full; reader progress is best-effort persistence.
  }
}

export function loadReaderFontSize(): ReaderFontSize {
  const storage = getLocalStorage();
  if (!storage) return 16;
  try {
    const value = Number(storage.getItem(FONT_SIZE_KEY));
    return FONT_SIZES.includes(value as ReaderFontSize) ? value as ReaderFontSize : 16;
  } catch {
    return 16;
  }
}

export function saveReaderFontSize(size: ReaderFontSize): void {
  const storage = getLocalStorage();
  if (!storage || !FONT_SIZES.includes(size)) return;
  try {
    storage.setItem(FONT_SIZE_KEY, String(size));
  } catch {
    // Storage can be blocked or full; reader font preference is best-effort.
  }
}
