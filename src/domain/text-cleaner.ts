export interface CleanTextOptions {
  mergeBrokenLines?: boolean;
  stripCitations?: boolean;
  normalizeBlankLines?: boolean;
  stripNoiseLines?: boolean;
}

export interface CleanTextResult {
  cleaned: string;
  stats: { removedLines: number; mergedParagraphs: number; removedCitations: number };
}

export const MAX_CLEAN_INPUT_CHARS = 500_000;

const HTML_NO_CONTENT = new Set(['script', 'style', 'iframe', 'noscript', 'svg']);
const MARKDOWN_CITATION = /\[(\d+(?:\s*[-–]\s*\d+|\s*,\s*\d+)*)\]/g;
const BOILERPLATE = [
  '点击关注',
  '阅读原文',
  '长按扫码',
  '长按二维码',
  '关注公众号',
  '版权归原作者所有',
];

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:nbsp|amp|lt|gt|quot);|&#39;|&#\d+;|&#x[\da-f]+;/gi, (entity) => {
    const named: Record<string, string> = {
      '&nbsp;': ' ',
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
    };
    const lower = entity.toLowerCase();
    if (lower in named) return named[lower];

    const hexadecimal = /^&#x([\da-f]+);$/i.exec(entity);
    const decimal = /^&#(\d+);$/.exec(entity);
    const codePoint = hexadecimal ? Number.parseInt(hexadecimal[1], 16) : Number(decimal?.[1]);
    if (
      !Number.isInteger(codePoint)
      || codePoint < 0
      || codePoint > 0x10ffff
      || (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return entity;
    }
    return String.fromCodePoint(codePoint);
  });
}

function boundedInput(text: string): string {
  let end = Math.min(text.length, MAX_CLEAN_INPUT_CHARS);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end -= 1;
  return text.slice(0, end);
}

interface HtmlTag {
  start: number;
  end: number;
  name: string;
  closing: boolean;
}

function scanHtmlTags(text: string): HtmlTag[] {
  const tags: HtmlTag[] = [];
  let cursor = 0;
  let noCommentEnd = false;
  while (cursor < text.length) {
    const start = text.indexOf('<', cursor);
    if (start < 0) break;
    if (!noCommentEnd && text.startsWith('<!--', start)) {
      const close = text.indexOf('-->', start + 4);
      if (close >= 0) {
        cursor = close + 3;
        tags.push({ start, end: cursor, name: '!comment', closing: false });
        continue;
      }
      noCommentEnd = true;
    }
    const close = text.indexOf('>', start + 1);
    if (close < 0) break;
    const raw = text.slice(start, close + 1);
    const name = /^<\/?([a-z][\w:-]*)\b/i.exec(raw)?.[1].toLowerCase() ?? '';
    tags.push({ start, end: close + 1, name, closing: /^<\/[^>]+\s*>$/.test(raw) });
    cursor = close + 1;
  }
  return tags;
}

function findHtmlBlockEnds(tags: HtmlTag[]): Map<number, number> {
  const nextClosing = new Map<string, number>();
  const blockEnds = new Map<number, number>();
  // Resolve closing tags once, including missing closers, rather than retrying a
  // lazy block regex at every opening tag in malformed input.
  for (let index = tags.length - 1; index >= 0; index -= 1) {
    const tag = tags[index];
    if (tag.closing) nextClosing.set(tag.name, index);
    else if (HTML_NO_CONTENT.has(tag.name) || tag.name === 'pre' || tag.name === 'code') {
      const end = nextClosing.get(tag.name);
      if (end !== undefined) blockEnds.set(index, end);
    }
  }
  return blockEnds;
}

function stripTags(text: string, all = false): string {
  const tags = scanHtmlTags(text);
  const blockEnds = all ? null : findHtmlBlockEnds(tags);
  const output: string[] = [];
  let cursor = 0;
  for (let index = 0; index < tags.length; index += 1) {
    const tag = tags[index];
    if (!all && !/^[a-z]/.test(tag.name) && tag.name !== '!comment') continue;
    output.push(text.slice(cursor, tag.start));
    cursor = tag.end;
    const blockEnd = blockEnds?.get(index);
    if (HTML_NO_CONTENT.has(tag.name) && blockEnd !== undefined) {
      cursor = tags[blockEnd].end;
      index = blockEnd;
    }
  }
  output.push(text.slice(cursor));
  return output.join('');
}

function trimLineBreaks(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '\n') start += 1;
  while (end > start && text[end - 1] === '\n') end -= 1;
  return text.slice(start, end);
}

/** Convert a small, predictable subset of HTML into Markdown without parsing or executing it. */
export function htmlToCleanMarkdown(html: string): string {
  html = boundedInput(html);
  const tags = scanHtmlTags(html);
  const blockEnds = findHtmlBlockEnds(tags);
  const output: string[] = [];
  let cursor = 0;
  for (let index = 0; index < tags.length; index += 1) {
    const tag = tags[index];
    output.push(html.slice(cursor, tag.start));
    cursor = tag.end;
    const blockEnd = blockEnds.get(index);
    if (blockEnd !== undefined) {
      const close = tags[blockEnd];
      if (!HTML_NO_CONTENT.has(tag.name)) {
        const code = decodeHtmlEntities(stripTags(html.slice(tag.end, close.start)));
        output.push(tag.name === 'pre' ? `\n\`\`\`\n${trimLineBreaks(code)}\n\`\`\`\n` : `\`${code}\``);
      }
      cursor = close.end;
      index = blockEnd;
    } else if (/^h[1-4]$/.test(tag.name)) {
      output.push(tag.closing ? '\n' : `\n${'#'.repeat(Number(tag.name[1]))} `);
    } else if (tag.name === 'blockquote') {
      output.push(tag.closing ? '\n' : '\n> ');
    } else if (tag.name === 'li') {
      output.push(tag.closing ? '\n' : '- ');
    } else if (['ul', 'ol', 'p', 'div', 'section', 'tr', 'br'].includes(tag.name)) {
      output.push('\n');
    } else if (tag.closing && (tag.name === 'td' || tag.name === 'th')) {
      output.push(' | ');
    }
  }
  output.push(html.slice(cursor));
  const decoded = decodeHtmlEntities(stripTags(output.join(''), true));
  return decoded
    .replace(/[ \t]+/g, (spaces: string, offset: number) => decoded[offset + spaces.length] === '\n' ? '' : spaces)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 60) return false;
  const normalized = trimmed.replace(/[\s|·•。.!！?？:：,，、;；()（）\[\]「」『』【】_-]/g, '');
  return BOILERPLATE.some((phrase) => normalized === phrase || (normalized.includes(phrase) && trimmed.length <= 36));
}

function stripCitationsOutsideLinks(line: string): { text: string; count: number } {
  // Index escaped delimiters backwards so repeated unmatched '[' cannot scan
  // the rest of the line again for every possible link start.
  const nextClose = (delimiter: string): Int32Array => {
    const positions = new Int32Array(line.length + 2).fill(-1);
    for (let index = line.length - 1; index >= 0; index -= 1) {
      positions[index] = line[index] === '\\' && index + 1 < line.length
        ? positions[index + 2]
        : line[index] === delimiter ? index : positions[index + 1];
    }
    return positions;
  };
  const brackets = nextClose(']');
  const parentheses = nextClose(')');
  let count = 0;
  const strip = (text: string) => text.replace(MARKDOWN_CITATION, () => {
    count += 1;
    return '';
  });
  const output: string[] = [];
  let start = 0;
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] !== '[') continue;
    const labelEnd = brackets[index + 1];
    if (labelEnd < 0 || line[labelEnd + 1] !== '(') continue;
    const end = parentheses[labelEnd + 2];
    if (end < 0) continue;
    output.push(strip(line.slice(start, index)), line.slice(index, end + 1));
    start = end + 1;
    index = end;
  }
  output.push(strip(line.slice(start)));
  return { text: output.join(''), count };
}

function isFence(line: string): boolean {
  return /^\s*```/.test(line);
}

function isStructuralLine(line: string): boolean {
  return /^\s*(?:#{1,6}\s|>\s?|[-*]\s+|\d+\.\s+|(?:Q|A):|::|->|=>)/i.test(line);
}

function mergeProseLines(lines: string[]): { lines: string[]; mergedParagraphs: number } {
  const merged: string[] = [];
  let prose: string[] = [];
  let mergedParagraphs = 0;
  let insideFence = false;

  const flushProse = () => {
    if (prose.length === 0) return;
    if (prose.length > 1) mergedParagraphs += 1;
    merged.push(prose.map((line) => line.trim()).join(' '));
    prose = [];
  };

  for (const line of lines) {
    if (isFence(line)) {
      flushProse();
      merged.push(line);
      insideFence = !insideFence;
      continue;
    }
    if (insideFence) {
      merged.push(line);
      continue;
    }
    if (!line.trim()) {
      flushProse();
      merged.push(line);
      continue;
    }
    if (isStructuralLine(line)) {
      flushProse();
      merged.push(line);
      continue;
    }
    prose.push(line);
  }
  flushProse();
  return { lines: merged, mergedParagraphs };
}

function collapseBlankLinesOutsideFences(text: string): string {
  const output: string[] = [];
  let insideFence = false;
  let blankLines = 0;
  for (const line of text.split('\n')) {
    if (isFence(line)) {
      insideFence = !insideFence;
      blankLines = 0;
      output.push(line);
    } else if (insideFence) {
      output.push(line);
    } else if (!line.trim()) {
      blankLines += 1;
      if (blankLines <= 1) output.push(line);
    } else {
      blankLines = 0;
      output.push(line);
    }
  }
  return output.join('\n');
}

export function cleanStudyText(raw: string, options: CleanTextOptions = {}): CleanTextResult {
  raw = boundedInput(raw);
  const mergeBrokenLines = options.mergeBrokenLines ?? true;
  const stripCitations = options.stripCitations ?? true;
  const normalizeBlankLines = options.normalizeBlankLines ?? true;
  const stripNoiseLines = options.stripNoiseLines ?? true;
  const stats = { removedLines: 0, mergedParagraphs: 0, removedCitations: 0 };
  const normalized = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const kept: string[] = [];
  let insideFence = false;

  for (const line of normalized.split('\n')) {
    if (isFence(line)) {
      insideFence = !insideFence;
      kept.push(line);
      continue;
    }
    if (insideFence) {
      kept.push(line);
      continue;
    }
    if (stripNoiseLines && isNoiseLine(line)) {
      stats.removedLines += 1;
      continue;
    }
    if (stripCitations) {
      const result = stripCitationsOutsideLinks(line);
      kept.push(result.text.replace(/[ \t]{2,}/g, ' ').trimEnd());
      stats.removedCitations += result.count;
    } else {
      kept.push(line);
    }
  }

  let lines = kept;
  if (mergeBrokenLines) {
    const result = mergeProseLines(lines);
    lines = result.lines;
    stats.mergedParagraphs = result.mergedParagraphs;
  }

  let cleaned = lines.join('\n').trim();
  if (normalizeBlankLines) cleaned = collapseBlankLinesOutsideFences(cleaned);
  return { cleaned, stats };
}
