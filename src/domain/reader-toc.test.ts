import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  extractReaderToc,
  loadReaderFontSize,
  loadReaderProgress,
  saveReaderFontSize,
  saveReaderProgress,
} from './reader-toc';
import type { SourceBlock } from './source';

function block(text: string, overrides: Partial<SourceBlock> = {}): SourceBlock {
  return { text, start: 0, end: text.length, heading: null, locator: '', ordinal: 0, isHeading: false, ...overrides };
}

function mockStorage() {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
  vi.stubGlobal('window', { localStorage: storage });
  return { storage, values };
}

afterEach(() => vi.unstubAllGlobals());

describe('extractReaderToc', () => {
  it('uses heading flags, clamps levels, strips Markdown wrappers, and keeps source indexes', () => {
    const blocks = [
      block('body'),
      block('**Main `idea`**', { isHeading: true, heading: '**Main `idea`**' }),
      block('### Deep', { isHeading: true, heading: '### Deep' }),
      block('Too deep', { isHeading: true, heading: '**Too deep**', level: 8 } as Partial<SourceBlock>),
    ];
    expect(extractReaderToc(blocks)).toEqual([
      { id: 'toc-1', blockIndex: 1, level: 1, title: 'Main idea' },
      { id: 'toc-2', blockIndex: 2, level: 3, title: 'Deep' },
      { id: 'toc-3', blockIndex: 3, level: 3, title: 'Too deep' },
    ]);
  });
});

describe('reader preferences', () => {
  it('clamps and rounds progress, retains the 100 most recently saved sources, and tolerates storage errors', () => {
    const { storage } = mockStorage();
    saveReaderProgress('source-a', 0.6789);
    expect(loadReaderProgress('source-a')).toBe(0.679);
    saveReaderProgress('source-a', 5);
    expect(loadReaderProgress('source-a')).toBe(1);
    saveReaderProgress('source-a', -1);
    expect(loadReaderProgress('source-a')).toBe(0);

    for (let index = 0; index < 101; index += 1) saveReaderProgress(`source-${index}`, index / 101);
    const parsed = JSON.parse(storage.getItem('fold.readerProgress') ?? '{}') as Record<string, number>;
    expect(Object.keys(parsed)).toHaveLength(100);
    expect(parsed['source-0']).toBeUndefined();
    expect(loadReaderProgress('source-100')).toBe(0.99);

    vi.stubGlobal('window', { get localStorage(): never { throw new Error('blocked'); } });
    expect(loadReaderProgress('source-a')).toBe(0);
    expect(() => saveReaderProgress('source-a', 0.5)).not.toThrow();
  });

  it('defaults the font size to 16 and persists only supported values', () => {
    const { storage } = mockStorage();
    expect(loadReaderFontSize()).toBe(16);
    saveReaderFontSize(18);
    expect(storage.getItem('fold.readerFontSize')).toBe('18');
    expect(loadReaderFontSize()).toBe(18);
    storage.setItem('fold.readerFontSize', '99');
    expect(loadReaderFontSize()).toBe(16);
  });
});
