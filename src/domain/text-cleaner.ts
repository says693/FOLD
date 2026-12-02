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

const HTML_NO_CONTENT = /<(script|style|iframe|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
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

function stripTags(text: string): string {
  return text.replace(/<\/?[a-z][^>]*>/gi, '');
}

/** Convert a small, predictable subset of HTML into Markdown without parsing or executing it. */
export function htmlToCleanMarkdown(html: string): string {
  let markdown = html
    .replace(HTML_NO_CONTENT, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_match, contents: string) => {
      const code = decodeHtmlEntities(stripTags(contents)).replace(/^\n+|\n+$/g, '');
      return `\n\`\`\`\n${code}\n\`\`\`\n`;
    })
    .replace(/<h([1-4])\b[^>]*>/gi, (_match, level: string) => `\n${'#'.repeat(Number(level))} `)
    .replace(/<\/h[1-4]\s*>/gi, '\n')
    .replace(/<blockquote\b[^>]*>/gi, '\n> ')
    .replace(/<\/blockquote\s*>/gi, '\n')
    .replace(/<(?:ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:ul|ol)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/li\s*>/gi, '\n')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_match, contents: string) => {
      const code = decodeHtmlEntities(stripTags(contents));
      return `\`${code}\``;
    })
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|tr)\s*>/gi, '\n')
    .replace(/<(?:p|div|section|tr)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:td|th)\s*>/gi, ' | ')
    .replace(/<[^>]*>/g, '');

  markdown = decodeHtmlEntities(markdown)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return markdown;
}

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 60) return false;
  const normalized = trimmed.replace(/[\s|·•。.!！?？:：,，、;；()（）\[\]「」『』【】_-]/g, '');
  return BOILERPLATE.some((phrase) => normalized === phrase || (normalized.includes(phrase) && trimmed.length <= 36));
}

function stripCitationsOutsideLinks(line: string): { text: string; count: number } {
  const links: string[] = [];
  const protectedLine = line.replace(/!?\[(?:\\.|[^\]])*\]\((?:\\.|[^)])*\)/g, (link) => {
    const token = `\u0000LINK${links.length}\u0000`;
    links.push(link);
    return token;
  });
  let count = 0;
  const withoutCitations = protectedLine.replace(MARKDOWN_CITATION, () => {
    count += 1;
    return '';
  });
  return {
    text: withoutCitations.replace(/\u0000LINK(\d+)\u0000/g, (_match, index: string) => links[Number(index)] ?? ''),
    count,
  };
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
