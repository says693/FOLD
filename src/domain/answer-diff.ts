import { stripClozeToPlainAnswer } from './cloze';

export interface AnswerDiffSegment {
  text: string;
  matched: boolean;
}

export interface AnswerDiffResult {
  skipped: boolean;
  coveragePct: number;
  matchedCount: number;
  totalKeyUnits: number;
  referenceSegments: AnswerDiffSegment[];
  missingKeywords: string[];
  summaryLabel: string;
}

const MAX_ANSWER_LENGTH = 4000;
const STOPWORDS = new Set(['a', 'an', 'the', 'is', 'are', 'of', 'to', 'in', 'on', 'and', 'or', 'for', 'with']);

function safeTruncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let end = maxLength;
  const before = text.charCodeAt(end - 1);
  const after = text.charCodeAt(end);
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end -= 1;
  return text.slice(0, end);
}

interface TokenSpan {
  kind: 'latin' | 'cjk';
  start: number;
  end: number;
  value: string;
}

function isLatinUnit(char: string): boolean {
  return (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') ||
    (char >= '0' && char <= '9') || char === '_' || char === '.' || char === '-';
}

function isCjk(char: string): boolean {
  return char >= '\u4E00' && char <= '\u9FFF';
}

function tokenize(text: string): TokenSpan[] {
  const spans: TokenSpan[] = [];
  let index = 0;

  while (index < text.length) {
    if (isCjk(text[index])) {
      const start = index;
      while (index < text.length && isCjk(text[index])) index += 1;
      spans.push({ kind: 'cjk', start, end: index, value: text.slice(start, index) });
      continue;
    }

    if (isLatinUnit(text[index])) {
      const start = index;
      while (index < text.length && isLatinUnit(text[index])) index += 1;
      let coreStart = start;
      let coreEnd = index;
      while (coreStart < coreEnd && (text[coreStart] === '.' || text[coreStart] === '-')) coreStart += 1;
      while (coreEnd > coreStart && (text[coreEnd - 1] === '.' || text[coreEnd - 1] === '-')) coreEnd -= 1;
      if (coreStart < coreEnd) {
        spans.push({ kind: 'latin', start: coreStart, end: coreEnd, value: text.slice(coreStart, coreEnd) });
      }
      continue;
    }

    index += 1;
  }

  return spans;
}

function unitsFor(spans: readonly TokenSpan[]): Set<string> {
  const units = new Set<string>();
  for (const span of spans) {
    if (span.kind === 'latin') {
      units.add(span.value.toLowerCase());
      continue;
    }
    if (span.value.length === 1) {
      units.add(span.value);
      continue;
    }
    for (let index = 0; index < span.value.length - 1; index += 1) {
      units.add(span.value.slice(index, index + 2));
    }
  }
  return units;
}

function makeSegments(text: string, matches: readonly boolean[]): AnswerDiffSegment[] {
  if (!text) return [];
  const segments: AnswerDiffSegment[] = [];
  let start = 0;
  for (let index = 1; index <= text.length; index += 1) {
    if (index < text.length && matches[index] === matches[start]) continue;
    const matched = matches[start];
    const previous = segments[segments.length - 1];
    const piece = text.slice(start, index);
    if (previous && previous.matched === matched) previous.text += piece;
    else segments.push({ text: piece, matched });
    start = index;
  }
  return segments;
}

function missingUnits(spans: readonly TokenSpan[], userUnits: ReadonlySet<string>, scoreUnits: ReadonlySet<string>): string[] {
  const missing = new Set<string>();
  for (const span of spans) {
    if (span.kind === 'latin') {
      const unit = span.value.toLowerCase();
      if (scoreUnits.has(unit) && !userUnits.has(unit)) missing.add(span.value);
      continue;
    }

    if (span.value.length === 1) {
      if (scoreUnits.has(span.value) && !userUnits.has(span.value)) missing.add(span.value);
      continue;
    }

    let index = 0;
    while (index < span.value.length - 1) {
      const unit = span.value.slice(index, index + 2);
      if (!scoreUnits.has(unit) || userUnits.has(unit)) {
        index += 1;
        continue;
      }
      const start = index;
      index += 1;
      while (index < span.value.length - 1) {
        const next = span.value.slice(index, index + 2);
        if (!scoreUnits.has(next) || userUnits.has(next)) break;
        index += 1;
      }
      missing.add(span.value.slice(start, index + 1));
      index += 1;
    }
  }
  return Array.from(missing).slice(0, 6);
}

function summaryFor(coveragePct: number): string {
  if (coveragePct >= 80) return `要点覆盖约 ${coveragePct}%，请核对细节后自行评级`;
  if (coveragePct >= 45) return `要点覆盖约 ${coveragePct}%，部分关键词未命中`;
  return `要点覆盖偏低（${coveragePct}%），建议重点核对高亮漏点`;
}

export function compareRecallAnswer(userAnswer: string, referenceAnswer: string): AnswerDiffResult {
  const cleanedUser = stripClozeToPlainAnswer(safeTruncate(userAnswer, MAX_ANSWER_LENGTH));
  const cleanedRef = stripClozeToPlainAnswer(safeTruncate(referenceAnswer, MAX_ANSWER_LENGTH));
  const referenceSpans = tokenize(cleanedRef);
  const userUnits = unitsFor(tokenize(cleanedUser));
  const referenceUnits = unitsFor(referenceSpans);
  const meaningfulUnits = new Set(Array.from(referenceUnits).filter((unit) => !STOPWORDS.has(unit)));
  const scoreUnits = meaningfulUnits.size > 0 ? meaningfulUnits : referenceUnits;

  if (cleanedUser.trim() === '' || userAnswer.trim() === '【想不起来】') {
    return {
      skipped: true,
      coveragePct: 0,
      matchedCount: 0,
      totalKeyUnits: referenceUnits.size,
      referenceSegments: cleanedRef ? [{ text: cleanedRef, matched: false }] : [],
      missingKeywords: missingUnits(referenceSpans, userUnits, scoreUnits),
      summaryLabel: '未作答或标记为想不起来，建议对照参考答案重新回忆。',
    };
  }

  const matchedPositions = Array.from({ length: cleanedRef.length }, () => false);
  let matchedCount = 0;
  for (const unit of scoreUnits) {
    if (userUnits.has(unit)) matchedCount += 1;
  }

  for (const span of referenceSpans) {
    if (span.kind === 'latin') {
      if (userUnits.has(span.value.toLowerCase())) {
        for (let position = span.start; position < span.end; position += 1) matchedPositions[position] = true;
      }
      continue;
    }

    if (span.value.length === 1) {
      if (userUnits.has(span.value)) matchedPositions[span.start] = true;
      continue;
    }
    for (let index = 0; index < span.value.length - 1; index += 1) {
      const unit = span.value.slice(index, index + 2);
      if (userUnits.has(unit)) {
        matchedPositions[span.start + index] = true;
        matchedPositions[span.start + index + 1] = true;
      }
    }
  }

  const coveragePct = scoreUnits.size > 0
    ? Math.round((matchedCount / scoreUnits.size) * 100)
    : cleanedUser.trim() === cleanedRef.trim() ? 100 : 0;

  return {
    skipped: false,
    coveragePct,
    matchedCount,
    totalKeyUnits: scoreUnits.size,
    referenceSegments: makeSegments(cleanedRef, matchedPositions),
    missingKeywords: missingUnits(referenceSpans, userUnits, scoreUnits),
    summaryLabel: summaryFor(coveragePct),
  };
}
