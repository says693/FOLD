import type { BatchParsedCard } from './types';

const DEFAULT_MAX_CSV_CHARS = 500_000;
export const MAX_CSV_ROWS = 2000;
export type CsvSkippedRow = { line: number; reason: string };

type CsvRow = { line: number; fields: string[] };
type HeaderField = 'question' | 'answer' | 'conceptName' | 'tags';
type HeaderColumns = Partial<Record<HeaderField, number>>;

function normalizeCsvTags(tags?: string[]): string[] {
  if (!tags) return [];
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/^#+/u, '').trim();
    const tag = Array.from(trimmed).slice(0, 24).join('');
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    normalized.push(tag);
    if (normalized.length === 8) break;
  }
  return normalized;
}

const HEADER_KEYWORDS = new Map<string, HeaderField>([
  ...['question', 'q', 'front', 'term', '问题', '题目'].map((key) => [key, 'question'] as const),
  ...['answer', 'a', 'back', 'definition', '答案', '释义'].map((key) => [key, 'answer'] as const),
  ...['concept', 'title', 'topic', '概念', '标题'].map((key) => [key, 'conceptName'] as const),
  ...['tags', 'tag', '标签'].map((key) => [key, 'tags'] as const),
]);

function safePrefix(text: string, limit: number): string {
  let end = Math.min(text.length, limit);
  const before = text.charCodeAt(end - 1);
  const after = text.charCodeAt(end);
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end -= 1;
  return text.slice(0, end);
}

function detectHeader(fields: string[]): HeaderColumns | null {
  const columns: HeaderColumns = {};
  let matches = 0;
  for (const [index, field] of fields.entries()) {
    const key = HEADER_KEYWORDS.get(field.trim().toLowerCase());
    if (!key) continue;
    matches += 1;
    columns[key] ??= index;
  }
  return matches >= 2 && (columns.question !== undefined || columns.answer !== undefined) ? columns : null;
}

export function parseCsvRecords(rawText: string, maxChars?: number): {
  rows: CsvRow[];
  errors: CsvSkippedRow[];
  truncated: boolean;
} {
  const requestedLimit = Math.max(1, maxChars ?? DEFAULT_MAX_CSV_CHARS);
  const limit = Number.isNaN(requestedLimit) ? DEFAULT_MAX_CSV_CHARS : Math.floor(requestedLimit);
  const text = safePrefix(rawText, limit).replace(/^\uFEFF/u, '');
  const rows: CsvRow[] = [];
  const errors: CsvSkippedRow[] = [];
  let truncated = rawText.length > limit;
  let fields: string[] = [];
  let field: string[] = [];
  let quoted = false;
  let recordStarted = false;
  let line = 1;
  let startLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field.push('"');
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field.push(char);
        if (char === '\r' || char === '\n') {
          if (char === '\r' && text[index + 1] === '\n') field.push(text[++index]);
          line += 1;
        }
      }
    } else if (char === '"' && field.every((item) => item === ' ' || item === '\t')) {
      field = [];
      quoted = true;
      recordStarted = true;
    } else if (char === ',') {
      fields.push(field.join(''));
      field = [];
      recordStarted = true;
    } else if (char === '\r' || char === '\n') {
      fields.push(field.join(''));
      rows.push({ line: startLine, fields });
      fields = [];
      field = [];
      recordStarted = false;
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      startLine = line;
      if (rows.length === MAX_CSV_ROWS) {
        truncated ||= index + 1 < text.length;
        return { rows, errors, truncated };
      }
    } else {
      field.push(char);
      recordStarted = true;
    }
  }

  if (quoted) errors.push({ line: startLine, reason: 'CSV 引号未闭合' });
  else if (recordStarted) rows.push({ line: startLine, fields: [...fields, field.join('')] });
  return { rows, errors, truncated };
}

function hasUnquotedTab(text: string): boolean {
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '"') {
      if (quoted && text[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (text[index] === '\t' && !quoted) {
      return true;
    }
  }
  return false;
}

export function looksLikeCsvCards(rawText: string): boolean {
  if (
    !rawText.trim()
    || /^[ \t]*(?:Q|A|问|答)\s*[:：]/imu.test(rawText)
    || /^[ \t]{0,3}##[ \t]+/mu.test(rawText)
    || hasUnquotedTab(rawText)
  ) return false;
  const { rows } = parseCsvRecords(safePrefix(rawText, 8000), 8000);
  const active = rows.filter(({ fields }) => fields.some((field) => field.trim()));
  const multiColumn = active.filter(({ fields }) => fields.length >= 2);
  return multiColumn.length >= 2
    || (multiColumn.length > 0 && (
      detectHeader(active[0].fields) !== null
      || multiColumn.some(({ fields }) => fields.some((field) => field.includes(',')))
    ));
}

export function parseCsvCardItems(rawText: string): {
  items: BatchParsedCard[];
  skipped: CsvSkippedRow[];
  truncated: boolean;
} {
  const { rows, errors, truncated } = parseCsvRecords(rawText);
  const items: BatchParsedCard[] = [];
  const skipped: CsvSkippedRow[] = [];
  let header: HeaderColumns | null = null;
  let firstRecord = true;
  for (const { line, fields } of rows) {
    if (fields.every((field) => !field.trim())) continue;
    if (firstRecord) {
      firstRecord = false;
      header = detectHeader(fields);
      if (header) continue;
    }
    const columns = header ?? (fields.length >= 4
      ? { conceptName: 0, question: 1, answer: 2, tags: 3 }
      : { question: 0, answer: 1, tags: 2 });
    const value = (key: HeaderField) => {
      const index = columns[key];
      return index === undefined ? '' : (fields[index] ?? '').trim();
    };
    const question = value('question');
    const answer = value('answer');
    if (!question || !answer) {
      skipped.push({ line, reason: '缺少题目或答案' });
      continue;
    }
    const fallbackConcept = question.replace(/\s+/gu, ' ').replace(/[?？。!！]+$/u, '').trim();
    const tags = normalizeCsvTags(value('tags').split(/[\s,，;；/]+/u));
    items.push({
      conceptName: value('conceptName') || Array.from(fallbackConcept).slice(0, 48).join('') || '未命名概念',
      question,
      answer,
      ...(tags.length > 0 ? { tags } : {}),
    });
  }
  return { items, skipped: [...skipped, ...errors], truncated };
}
