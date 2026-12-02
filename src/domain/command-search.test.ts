import { describe, expect, it } from 'vitest';

import { filterCommandItems } from './command-search';
import type { SearchableCommand } from './command-search';

const commands: SearchableCommand[] = [
  { id: 'subtitle', title: 'Overview', subtitle: 'Open the study dashboard' },
  { id: 'keyword', title: 'Settings', keywords: ['study dashboard'] },
  { id: 'contains', title: 'Open Study Dashboard' },
  { id: 'prefix', title: 'Study dashboard details' },
  { id: 'exact', title: 'Study dashboard' },
  { id: 'partial', title: 'Study tools', subtitle: 'dashboard options' },
];

describe('filterCommandItems', () => {
  it('ranks exact, prefix, title contains, keyword, then subtitle matches', () => {
    expect(filterCommandItems(commands, 'study dashboard').map((item) => item.id)).toEqual([
      'exact', 'prefix', 'contains', 'partial', 'keyword', 'subtitle',
    ]);
  });

  it('matches all query tokens across searchable fields case-insensitively and respects limits', () => {
    expect(filterCommandItems(commands, 'STUDY   DASHBOARD', 3).map((item) => item.id))
      .toEqual(['exact', 'prefix', 'contains']);
    expect(filterCommandItems(commands, 'study missing')).toEqual([]);
  });

  it('returns a shallow leading slice for an empty query and clamps negative limits', () => {
    expect(filterCommandItems(commands, '   ', 2)).toEqual(commands.slice(0, 2));
    expect(filterCommandItems(commands, 'study', -1)).toEqual([]);
  });
});
