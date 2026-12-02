export interface SearchableCommand {
  id: string;
  title: string;
  subtitle?: string;
  keywords?: string[];
}

function normalize(value: string): string {
  return value.toLocaleLowerCase().trim().replace(/\s+/g, ' ');
}

export function filterCommandItems<T extends { title: string; subtitle?: string; keywords?: string[] }>(
  items: T[],
  query: string,
  limit = 20,
): T[] {
  const normalizedQuery = normalize(query);
  const maxResults = Math.max(0, Math.floor(limit));
  if (!normalizedQuery) return items.slice(0, maxResults);
  const tokens = normalizedQuery.split(/\s+/);

  return items
    .map((item, index) => {
      const title = normalize(item.title);
      const subtitle = normalize(item.subtitle ?? '');
      const keywords = (item.keywords ?? []).map(normalize);
      const searchable = [title, subtitle, ...keywords];
      if (!tokens.every((token) => searchable.some((field) => field.includes(token)))) return null;

      let score = 0;
      if (title === normalizedQuery) score = 10000;
      else if (title.startsWith(normalizedQuery)) score = 8000;
      else if (title.includes(normalizedQuery)) score = 6000;
      else {
        const titleMatches = tokens.filter((token) => title.includes(token)).length;
        const keywordMatches = tokens.filter((token) => keywords.some((keyword) => keyword.includes(token))).length;
        const subtitleMatches = tokens.filter((token) => subtitle.includes(token)).length;
        if (titleMatches > 0) score = 5000 + titleMatches;
        else if (keywordMatches > 0) score = 3000 + keywordMatches;
        else if (subtitleMatches > 0) score = 1000 + subtitleMatches;
      }
      return { item, index, score };
    })
    .filter((result): result is { item: T; index: number; score: number } => result !== null)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, maxResults)
    .map(({ item }) => item);
}
