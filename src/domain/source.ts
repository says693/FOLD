export interface SourceBlock {
  text: string;
  start: number;
  end: number;
  heading: string | null;
  locator: string;
  ordinal: number;
  isHeading: boolean;
}

export interface SplitSourceOptions {
  maxBlockChars?: number;
  sentenceMinChars?: number;
}

export interface QuoteLocateResult {
  startUtf16: number;
  endUtf16: number;
  prefix: string;
  suffix: string;
  matchCount: number;
  ambiguous: boolean;
  confidence: 'exact_unique' | 'context_disambiguated' | 'ambiguous_fallback';
}

interface RawBlock {
  text: string;
  start: number;
  end: number;
  heading: string | null;
  isHeading: boolean;
}

const PARAGRAPH_BREAK = /(?:\r?\n)[ \t]*(?:\r?\n)+/g;
const HEADING = /^(#{1,6})[ \t]+(.+)$/;
const SENTENCE_BOUNDARY = new Set(['。', '！', '？', '.', '!', '?', '\n']);
const DEFAULT_MAX_BLOCK_CHARS = 1400;
const DEFAULT_SENTENCE_MIN_CHARS = 450;

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function splitLongBlock(
  block: RawBlock,
  content: string,
  maxBlockChars: number,
  sentenceMinChars: number,
): RawBlock[] {
  if (block.isHeading || block.text.length <= maxBlockChars) {
    return [block];
  }
  const out: RawBlock[] = [];
  let bufStart = block.start;
  let i = block.start;
  while (i < block.end) {
    const ch = content[i];
    const code = content.charCodeAt(i);
    const step = isHighSurrogate(code) && i + 1 < block.end && isLowSurrogate(content.charCodeAt(i + 1)) ? 2 : 1;
    i += step;
    if (SENTENCE_BOUNDARY.has(ch) && i - bufStart >= sentenceMinChars) {
      const slice = content.slice(bufStart, i);
      const lead = slice.length - slice.trimStart().length;
      const trail = slice.length - slice.trimEnd().length;
      const trimmedStart = bufStart + lead;
      const trimmedEnd = i - trail;
      if (trimmedEnd > trimmedStart) {
        out.push({
          text: content.slice(trimmedStart, trimmedEnd),
          start: trimmedStart,
          end: trimmedEnd,
          heading: block.heading,
          isHeading: false,
        });
      }
      bufStart = i;
    }
  }
  if (bufStart < block.end) {
    const slice = content.slice(bufStart, block.end);
    const lead = slice.length - slice.trimStart().length;
    const trail = slice.length - slice.trimEnd().length;
    const trimmedStart = bufStart + lead;
    const trimmedEnd = block.end - trail;
    if (trimmedEnd > trimmedStart) {
      out.push({
        text: content.slice(trimmedStart, trimmedEnd),
        start: trimmedStart,
        end: trimmedEnd,
        heading: block.heading,
        isHeading: false,
      });
    }
  }
  return out.length > 0 ? out : [block];
}

/**
 * Split source text into display blocks while keeping exact UTF-16 offsets.
 * The offsets are what get stored as evidence anchors.
 */
export function splitSourceBlocks(
  content: string,
  options: SplitSourceOptions = {},
): SourceBlock[] {
  const maxBlockChars = options.maxBlockChars ?? DEFAULT_MAX_BLOCK_CHARS;
  const sentenceMinChars = options.sentenceMinChars ?? DEFAULT_SENTENCE_MIN_CHARS;
  const raw: RawBlock[] = [];
  let activeHeading: string | null = null;
  let cursor = 0;

  const pushSegment = (segmentStart: number, segmentEnd: number) => {
    const segment = content.slice(segmentStart, segmentEnd);
    if (!segment.trim()) return;
    const leading = segment.length - segment.trimStart().length;
    const trailing = segment.length - segment.trimEnd().length;
    const body = segment.slice(leading, segment.length - trailing);
    const bodyStart = segmentStart + leading;
    if (!body) return;

    const firstBreak = body.search(/\r?\n/);
    const firstLine = firstBreak >= 0 ? body.slice(0, firstBreak) : body;
    const match = HEADING.exec(firstLine);

    if (match) {
      activeHeading = match[2].trim();
      const headingText = activeHeading;
      const offset = body.indexOf(headingText);
      if (offset >= 0) {
        raw.push({
          text: headingText,
          start: bodyStart + offset,
          end: bodyStart + offset + headingText.length,
          heading: activeHeading,
          isHeading: true,
        });
      }
      if (firstBreak >= 0) {
        const restRaw = body.slice(firstBreak + 1);
        const rest = restRaw.trim();
        if (rest) {
          const restOffset = body.indexOf(rest, firstBreak + 1);
          raw.push(
            ...splitLongBlock(
              {
                text: rest,
                start: bodyStart + restOffset,
                end: bodyStart + restOffset + rest.length,
                heading: activeHeading,
                isHeading: false,
              },
              content,
              maxBlockChars,
              sentenceMinChars,
            ),
          );
        }
      }
      return;
    }

    raw.push(
      ...splitLongBlock(
        {
          text: body,
          start: bodyStart,
          end: bodyStart + body.length,
          heading: activeHeading,
          isHeading: false,
        },
        content,
        maxBlockChars,
        sentenceMinChars,
      ),
    );
  };

  let match: RegExpExecArray | null;
  PARAGRAPH_BREAK.lastIndex = 0;
  while ((match = PARAGRAPH_BREAK.exec(content)) !== null) {
    pushSegment(cursor, match.index);
    cursor = match.index + match[0].length;
  }
  pushSegment(cursor, content.length);

  return raw.map((block, index) => ({
    ...block,
    ordinal: index + 1,
    locator: block.heading ? `§${block.heading} · 第 ${index + 1} 段` : `第 ${index + 1} 段`,
  }));
}

export function contextAround(
  content: string,
  startUtf16: number,
  endUtf16: number,
  radius = 48,
): { prefix: string; suffix: string } {
  const safeStart = Math.max(0, Math.min(startUtf16, content.length));
  const safeEnd = Math.max(safeStart, Math.min(endUtf16, content.length));
  let leftStart = Math.max(0, safeStart - Math.max(0, radius));
  if (
    leftStart > 0 &&
    leftStart < safeStart &&
    isLowSurrogate(content.charCodeAt(leftStart)) &&
    isHighSurrogate(content.charCodeAt(leftStart - 1))
  ) {
    leftStart += 1;
  }
  let rightEnd = Math.min(content.length, safeEnd + Math.max(0, radius));
  if (
    rightEnd > safeEnd &&
    rightEnd < content.length &&
    isHighSurrogate(content.charCodeAt(rightEnd - 1)) &&
    isLowSurrogate(content.charCodeAt(rightEnd))
  ) {
    rightEnd -= 1;
  }
  return {
    prefix: content.slice(leftStart, safeStart),
    suffix: content.slice(safeEnd, rightEnd),
  };
}

export function locateQuote(
  content: string,
  exact: string,
  opts: { prefix?: string; suffix?: string; hintStart?: number } = {},
): QuoteLocateResult | null {
  if (!exact || !exact.trim()) return null;
  const positions: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= content.length - exact.length) {
    const idx = content.indexOf(exact, searchFrom);
    if (idx < 0) break;
    positions.push(idx);
    searchFrom = idx + 1;
  }
  if (positions.length === 0) return null;

  const prefix = opts.prefix ?? '';
  const suffix = opts.suffix ?? '';
  const hintStart = typeof opts.hintStart === 'number' && opts.hintStart >= 0 ? opts.hintStart : -1;

  let bestStart = positions[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestMatchedContext = false;

  for (const start of positions) {
    let score = 0;
    let contextHit = false;
    if (prefix.length > 0) {
      const avail = Math.min(start, prefix.length);
      if (avail > 0 && content.slice(start - avail, start) === prefix.slice(prefix.length - avail)) {
        score += 40 + avail;
        contextHit = true;
      } else {
        score -= 20;
      }
    }
    if (suffix.length > 0) {
      const after = start + exact.length;
      const avail = Math.min(content.length - after, suffix.length);
      if (avail > 0 && content.slice(after, after + avail) === suffix.slice(0, avail)) {
        score += 40 + avail;
        contextHit = true;
      } else {
        score -= 20;
      }
    }
    if (hintStart >= 0) {
      const distance = Math.abs(start - hintStart);
      score += Math.max(0, 120 - Math.min(120, distance));
    }
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
      bestMatchedContext = contextHit;
    }
  }

  const endUtf16 = bestStart + exact.length;
  const around = contextAround(content, bestStart, endUtf16);
  const matchCount = positions.length;
  return {
    startUtf16: bestStart,
    endUtf16,
    prefix: around.prefix,
    suffix: around.suffix,
    matchCount,
    ambiguous: matchCount > 1,
    confidence:
      matchCount === 1
        ? 'exact_unique'
        : bestMatchedContext
          ? 'context_disambiguated'
          : 'ambiguous_fallback',
  };
}

export const resolveQuote = locateQuote;

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, '');
}

export function verifyQuoteInText(sourceText: string, quote: string): boolean {
  const normalizedQuote = normalizeWhitespace(quote);
  if (!normalizedQuote) return false;
  return normalizeWhitespace(sourceText).includes(normalizedQuote);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (isHighSurrogate(code) && i + 1 < text.length && isLowSurrogate(text.charCodeAt(i + 1))) {
      const low = text.charCodeAt(i + 1);
      code = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
      i += 1;
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Pure TypeScript synchronous SHA-256 over UTF-8 bytes.
 * Zero Node or WebCrypto dependency so domain checks work everywhere synchronously.
 */
export function sha256Hex(text: string): string {
  const input = encodeUtf8(text);
  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

export function contentHashShort(hash: string): string {
  return hash.slice(0, 10);
}

export function sourceKicker(origin: string): string {
  if (origin === 'sample') return '示例档案';
  if (origin === 'external') return '外部片段';
  if (origin === 'revision') return '修订版本';
  if (origin === 'guided_catalog') return '内置导学材料';
  if (origin === 'guided_custom') return '自定义导学材料';
  return '导入材料';
}

export function truncateChars(text: string, limit: number): string {
  if (!text) return '';
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  return `${chars.slice(0, limit).join('')}…`;
}

export function charCount(text: string): number {
  return Array.from(text).length;
}

export function ankiField(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\t/g, '    ')
    .replace(/\r\n/g, '<br>')
    .replace(/\n/g, '<br>')
    .replace(/\r/g, '<br>');
}

export function firstSentence(text: string, limit: number): string {
  const trimmed = text.trim();
  const chars = Array.from(trimmed);
  let out = '';
  let count = 0;
  for (const ch of chars) {
    out += ch;
    count += 1;
    if ((ch === '。' || ch === '！' || ch === '？' || ch === '.' || ch === '!' || ch === '?') && count >= 12) {
      break;
    }
    if (count >= limit) {
      break;
    }
  }
  if (count < chars.length) {
    out += '…';
  }
  return out;
}
