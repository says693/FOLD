import { contextAround, splitSourceBlocks } from './source';
import { extractClozeAnswers, hasCloze, stripClozeToPlainAnswer } from './cloze';
import { MAX_CSV_ROWS, looksLikeCsvCards, parseCsvCardItems } from './csv-cards';
import type {
  BatchCardFormat,
  BatchParseResult,
  BatchParsedCard,
  ExtractedSourceCard,
} from './types';

interface Candidate extends BatchParsedCard {
  line: number;
}

interface SourceCandidate extends ExtractedSourceCard {
  definition: boolean;
}

const QA_MARKER = /^\s*(Q|A|问|答|题目|答案)\s*[:：]\s*(.*)$/i;
const CONCEPT_MARKER = /^\s*(?:概念|concept)\s*[:：]\s*(.*)$/i;
const ANKI_HEADER = /^\s*#(?:separator|html|tags)\s*:/i;
export const MAX_BATCH_INPUT_CHARS = 500_000;

export function normalizeTags(tags?: string[]): string[] {
  if (!tags) return [];
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/^#+/, '').trim();
    const tag = Array.from(trimmed).slice(0, 24).join('');
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    normalized.push(tag);
    if (normalized.length === 8) break;
  }
  return normalized;
}

function isHexColorTag(tag: string): boolean {
  if (!tag.startsWith('#')) return false;
  const value = tag.slice(1);
  return (value.length === 3 || value.length === 4 || value.length === 6 || value.length === 8)
    && /^[0-9a-f]+$/i.test(value);
}

function stripTrailingTags(text: string): { text: string; tags: string[] } {
  const trimmed = text.trimEnd();
  let cursor = trimmed.length;
  let tailStart = trimmed.length;
  const trailingTokens: string[] = [];
  while (cursor > 0) {
    while (cursor > 0 && /\s/u.test(trimmed[cursor - 1])) cursor -= 1;
    const tokenEnd = cursor;
    while (cursor > 0 && !/\s/u.test(trimmed[cursor - 1])) cursor -= 1;
    const token = trimmed.slice(cursor, tokenEnd);
    const tokenLength = Array.from(token).length;
    if (!token.startsWith('#') || token.startsWith('##') || tokenLength < 2 || tokenLength > 25) break;
    trailingTokens.unshift(token);
    tailStart = cursor;
    if (cursor === 0) break;
  }
  if (trailingTokens.length === 0) return { text: trimmed, tags: [] };
  const retainedColors = trailingTokens.filter(isHexColorTag);
  const prefix = trimmed.slice(0, tailStart).trimEnd();
  const retainedText = retainedColors.length
    ? `${prefix}${prefix ? ' ' : ''}${retainedColors.join(' ')}`
    : prefix;
  return {
    text: retainedText,
    tags: normalizeTags(trailingTokens.filter((token) => !isHexColorTag(token))),
  };
}

function parseTagColumn(text: string | undefined): string[] {
  return normalizeTags(text?.split(/[,;\s]+/u).filter(Boolean));
}

function cleanLines(rawText: string): Array<{ text: string; line: number }> {
  return rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((text, index) => ({ text, line: index + 1 }))
    .filter(({ text }) => !ANKI_HEADER.test(text));
}

function normalizeConcept(question: string): string {
  const normalized = question.replace(/\s+/g, ' ').trim().replace(/[?？。！!]+$/, '');
  return Array.from(normalized).slice(0, 48).join('') || '未命名概念';
}

function parseQa(lines: Array<{ text: string; line: number }>): {
  candidates: Candidate[];
  skipped: BatchParseResult['skipped'];
} {
  const candidates: Candidate[] = [];
  const skipped: BatchParseResult['skipped'] = [];
  let current: Candidate | null = null;
  let field: 'question' | 'answer' | 'concept' = 'question';

  const finish = () => {
    if (!current) return;
    if (!current.question.trim() || !current.answer.trim()) {
      skipped.push({ line: current.line, reason: '问答块缺少问题或答案，已跳过。' });
    } else {
      candidates.push(current);
    }
    current = null;
  };

  for (const { text, line } of lines) {
    const trimmed = text.trim();
    if (!trimmed) {
      if (current) finish();
      continue;
    }
    const conceptMatch = CONCEPT_MARKER.exec(text);
    if (conceptMatch) {
      if (!current) current = { line, conceptName: '', question: '', answer: '' };
      current.conceptName = conceptMatch[1].trim();
      field = current.answer ? 'answer' : 'question';
      continue;
    }
    const marker = QA_MARKER.exec(text);
    if (marker) {
      const key = marker[1].toLowerCase();
      if (key === 'q' || key === '问' || key === '题目') {
        const pendingConcept: string =
          current && !current.question && !current.answer ? current.conceptName : '';
        if (current?.question || current?.answer) finish();
        current = { line, conceptName: pendingConcept, question: marker[2].trim(), answer: '' };
        field = 'question';
      } else {
        if (!current) current = { line, conceptName: '', question: '', answer: '' };
        current.answer = marker[2].trim();
        field = 'answer';
      }
      continue;
    }
    if (!current) {
      skipped.push({ line, reason: '内容不属于完整的问答块，已跳过。' });
      continue;
    }
    if (field === 'answer') current.answer += `${current.answer ? '\n' : ''}${trimmed}`;
    else if (field === 'question') current.question += `${current.question ? '\n' : ''}${trimmed}`;
  }
  finish();
  return { candidates, skipped };
}

function splitDelimitedLine(text: string): { question: string; answer: string; conceptName: string } | null {
  const delimiters = [':::', '::', '=>', '->', '｜', '|'];
  let delimiterIndex = -1;
  let delimiterLength = 0;
  for (const delimiter of delimiters) {
    const index = text.indexOf(delimiter);
    if (index >= 0) {
      delimiterIndex = index;
      delimiterLength = delimiter.length;
      break;
    }
  }

  if (delimiterIndex < 0) {
    const chineseColon = text.indexOf('：');
    if (chineseColon >= 0) {
      delimiterIndex = chineseColon;
      delimiterLength = 1;
    }
  }

  if (delimiterIndex < 0) {
    const prefix = /^\s*(?:Q|A|问|答)\s*:/i.test(text);
    if (prefix) return null;
    let index = text.indexOf(':');
    while (index >= 0) {
      const isUrlScheme = text[index - 1] === '/' && text[index + 1] === '/'
        || text[index + 1] === '/' && text[index + 2] === '/';
      if (!isUrlScheme) {
        delimiterIndex = index;
        delimiterLength = 1;
        break;
      }
      index = text.indexOf(':', index + 1);
    }
  }

  if (delimiterIndex < 0) return null;
  const stripBullet = (value: string) => value
    .trim()
    .replace(/^(?:[-•]\s+|\d+[.)]\s+)/, '')
    .trim();
  const front = stripBullet(text.slice(0, delimiterIndex));
  const answer = text.slice(delimiterIndex + delimiterLength).trim();
  if (!front || !answer) return null;
  const conceptMatch = /^\[([^\]]+)\]\s*(.+)$/.exec(front);
  return {
    conceptName: conceptMatch?.[1].trim() ?? '',
    question: conceptMatch?.[2].trim() ?? front,
    answer,
  };
}

function parseCsvLine(text: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

function parseClozeLines(lines: Array<{ text: string; line: number }>): {
  candidates: Candidate[];
  skipped: BatchParseResult['skipped'];
} {
  const candidates: Candidate[] = [];
  const skipped: BatchParseResult['skipped'] = [];
  let heading = '';
  for (const { text, line } of lines) {
    const headingMatch = /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/.exec(text);
    if (headingMatch) {
      heading = stripMarkdownNoise(headingMatch[1]);
      continue;
    }
    if (!text.trim() || !hasCloze(text)) continue;
    const cleaned = stripTrailingTags(text);
    const answers = extractClozeAnswers(cleaned.text);
    const answer = `答案：${answers.join('；')}\n完整：${stripClozeToPlainAnswer(cleaned.text)}`;
    if (!answers.length || !answer.trim()) {
      skipped.push({ line, reason: '挖空内容缺少可用答案，已跳过。' });
      continue;
    }
    const prompt = cleaned.text.replace(/\s+/g, ' ').trim();
    candidates.push({
      line,
      conceptName: heading || normalizeConcept(prompt.replace(/\{\{[^{}]*\}\}/gu, '填空')),
      question: cleaned.text,
      answer,
      tags: cleaned.tags,
    });
  }
  return { candidates, skipped };
}

function parseMarkdown(lines: Array<{ text: string; line: number }>): {
  candidates: Candidate[];
  skipped: BatchParseResult['skipped'];
} {
  const candidates: Candidate[] = [];
  const skipped: BatchParseResult['skipped'] = [];
  let heading = '';
  let headingLine = 1;
  let body: string[] = [];
  let fenced = false;
  const finish = () => {
    const answer = body.join('\n').trim();
    if (heading && answer) {
      const cleanHeading = stripMarkdownNoise(heading);
      candidates.push({
        line: headingLine,
        conceptName: cleanHeading,
        question: /[?？]$/.test(cleanHeading)
          ? cleanHeading
          : `请解释「${cleanHeading}」的核心内容。`,
        answer,
      });
    } else if (heading) {
      skipped.push({ line: headingLine, reason: '标题下没有可用正文，已跳过。' });
    }
    body = [];
  };
  for (const { text, line } of lines) {
    if (/^\s*```/.test(text)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = /^\s{0,3}#{2,3}\s+(.+?)\s*#*\s*$/.exec(text);
    if (match) {
      finish();
      heading = match[1].trim();
      headingLine = line;
    } else if (heading) {
      body.push(text);
    } else if (text.trim()) {
      skipped.push({ line, reason: '标题之前的正文不属于可配对章节，已跳过。' });
    }
  }
  finish();
  return { candidates, skipped };
}

function containsMarkdownHeadingOutsideFence(lines: Array<{ text: string; line: number }>): boolean {
  let fenced = false;
  for (const { text } of lines) {
    if (/^\s*```/.test(text)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced && /^\s{0,3}#{2,3}\s+/.test(text)) return true;
  }
  return false;
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/!?(\[([^\]]*)\])\([^)]*\)/g, '$2')
    .replace(/[`*_~>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBatchCards(rawText: string): BatchParseResult {
  const truncated = rawText.length > MAX_BATCH_INPUT_CHARS;
  const input = truncated ? rawText.slice(0, MAX_BATCH_INPUT_CHARS) : rawText;
  const lines = cleanLines(input);
  const active = lines.filter(({ text }) => text.trim());
  const hasQuestionMarker = active.some(({ text }) => {
    const key = QA_MARKER.exec(text)?.[1].toLowerCase();
    return key === 'q' || key === '问' || key === '题目';
  });
  const hasAnswerMarker = active.some(({ text }) => {
    const key = QA_MARKER.exec(text)?.[1].toLowerCase();
    return key === 'a' || key === '答' || key === '答案';
  });
  const hasQa = hasQuestionMarker || hasAnswerMarker;
  const delimiterLines = active.filter(({ text }) => splitDelimitedLine(text));
  const hasMarkdown = containsMarkdownHeadingOutsideFence(lines);
  let detectedFormat: BatchCardFormat = 'unknown';
  let parsed: { candidates: Candidate[]; skipped: BatchParseResult['skipped'] } = {
    candidates: [],
    skipped: [],
  };

  if (hasQa) {
    detectedFormat = 'qa';
    parsed = parseQa(lines);
  } else if (hasCloze(input)) {
    detectedFormat = 'cloze';
    parsed = parseClozeLines(lines);
  } else if (delimiterLines.length > 0) {
    detectedFormat = 'delimiter';
    parsed = {
      candidates: [],
      skipped: active
        .filter(({ text }) => !splitDelimitedLine(text))
        .map(({ line }) => ({ line, reason: '此行不符合正面与背面分隔格式，已跳过。' })),
    };
    for (const { text, line } of delimiterLines) {
      const values = splitDelimitedLine(text);
      if (values) parsed.candidates.push({ ...values, line });
    }
  } else if (hasMarkdown) {
    detectedFormat = 'markdown';
    parsed = parseMarkdown(lines);
  } else if (!active.some(({ text }) => text.includes('\t')) && looksLikeCsvCards(input)) {
    detectedFormat = 'csv';
    const csvResult = parseCsvCardItems(input);
    parsed = {
      candidates: csvResult.items.map((item, index) => ({
        ...item,
        answer: item.answer.replace(/<br\s*\/?>/gi, '\n'),
        line: index + 1,
      })),
      skipped: [...csvResult.skipped],
    };
    if (csvResult.truncated && !truncated) {
      parsed.skipped.push({
        line: 1,
        reason: `CSV 超过 ${MAX_CSV_ROWS} 行或 ${MAX_BATCH_INPUT_CHARS} 字符，已截断处理。`,
      });
    }
  } else if (active.some(({ text }) => text.includes('\t')) || active.some(({ text }) => text.includes(','))) {
    detectedFormat = 'tsv';
    parsed = { candidates: [], skipped: [] };
    for (const [{ text, line }, rowIndex] of active.map((entry, index) => [entry, index] as const)) {
      const fields = text.includes('\t') ? text.split('\t') : parseCsvLine(text);
      if (fields.length < 2 || !fields[0]?.trim() || !fields[1]?.trim()) {
        parsed.skipped.push({ line, reason: '该行至少需要问题和答案两列，已跳过。' });
        continue;
      }
      const first = fields[0].trim().toLocaleLowerCase();
      const second = fields[1].trim().toLocaleLowerCase();
      if (rowIndex === 0 && ((first === '问题' && second === '答案') || (first === 'question' && second === 'answer'))) {
        continue;
      }
      parsed.candidates.push({
        line,
        question: fields[0].trim(),
        answer: fields[1].trim().replace(/<br\s*\/?>/gi, '\n'),
        conceptName: fields.length > 3 ? (fields[fields.length - 1]?.trim() ?? '') : '',
        tags: fields.length > 2 ? parseTagColumn(fields[2]) : [],
      });
    }
  }

  const items: BatchParsedCard[] = [];
  const skipped = truncated
    ? [{ line: 1, reason: `输入超过 ${MAX_BATCH_INPUT_CHARS} 个字符，已截断处理。` }, ...parsed.skipped]
    : [...parsed.skipped];
  const seen = new Set<string>();
  for (const candidate of parsed.candidates) {
    const cleanQuestion = stripTrailingTags(candidate.question);
    const cleanAnswer = stripTrailingTags(candidate.answer);
    const question = cleanQuestion.text.trim();
    const answer = cleanAnswer.text.trim();
    if (!question || !answer) {
      skipped.push({ line: candidate.line, reason: '问题或答案为空，已跳过。' });
      continue;
    }
    if (question.length > 500 || answer.length > 4000) {
      skipped.push({ line: candidate.line, reason: '问题超过 500 字或答案超过 4000 字，已跳过。' });
      continue;
    }
    const conceptName = candidate.conceptName.trim() || normalizeConcept(question);
    const key = `${conceptName.toLocaleLowerCase()}\u0000${question.replace(/\s+/g, ' ').toLocaleLowerCase()}`;
    if (seen.has(key)) {
      skipped.push({ line: candidate.line, reason: '概念与问题重复，已跳过。' });
      continue;
    }
    seen.add(key);
    items.push({
      conceptName,
      question,
      answer,
      ...(normalizeTags([...(candidate.tags ?? []), ...cleanQuestion.tags, ...cleanAnswer.tags]).length > 0
        ? { tags: normalizeTags([...(candidate.tags ?? []), ...cleanQuestion.tags, ...cleanAnswer.tags]) }
        : {}),
    });
  }
  return { detectedFormat, items, skipped };
}

function sentenceParts(blockText: string, blockStart: number): Array<{ text: string; start: number; end: number }> {
  const parts: Array<{ text: string; start: number; end: number }> = [];
  const pattern = /[^。！？.!?\n]+(?:[。！？.!?]+|$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(blockText)) !== null) {
    const raw = match[0];
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    const text = raw.trim();
    if (text.length < 12) continue;
    parts.push({
      text,
      start: blockStart + match.index + lead,
      end: blockStart + match.index + raw.length - trail,
    });
  }
  return parts;
}

function isDefinition(text: string): boolean {
  return /(?:是|指|称为|等于|遵循|意味着)|\b(?:is|means|refers\s+to)\b/i.test(text);
}

function definitionSubject(sentence: string): string | null {
  const match = /(?:是指|指的是|是|指|称为|等于|遵循|意味着|：|:|\bis\b|\bmeans\b|\brefers\s+to\b)/i.exec(sentence);
  if (!match || match.index <= 0) return null;
  const subject = sentence
    .slice(0, match.index)
    .trim()
    .replace(/^(?:[-•]\s+|\d+[.)]\s+)/, '')
    .trim();
  const subjectLength = Array.from(subject).length;
  const sentenceLength = Array.from(sentence).length;
  return subjectLength >= 2 && subjectLength < sentenceLength ? subject : null;
}

export function extractCardsFromMarkdownSource(
  content: string,
  sourceTitle: string,
): ExtractedSourceCard[] {
  const candidates: SourceCandidate[] = [];
  const shortTitle = Array.from(sourceTitle.trim()).slice(0, 48).join('');
  const noSubjectHeadingCounts = new Map<string, number>();
  const pending: Array<{ sentence: { text: string; start: number; end: number }; block: ReturnType<typeof splitSourceBlocks>[number]; definitions: Array<{ text: string; start: number; end: number }>; blockIndex: number }> = [];
  for (const [blockIndex, block] of splitSourceBlocks(content).entries()) {
    if (block.isHeading) continue;
    const sentences = sentenceParts(block.text, block.start);
    const definitions = sentences.filter((sentence) => isDefinition(sentence.text));
    const selected = definitions.length > 0 ? definitions : sentences.slice(0, 1);
    for (const sentence of selected) {
      pending.push({ sentence, block, definitions, blockIndex: blockIndex + 1 });
      const cleanHeading = block.heading ? stripMarkdownNoise(block.heading) : '';
      if (!definitionSubject(sentence.text) && cleanHeading) {
        noSubjectHeadingCounts.set(cleanHeading, (noSubjectHeadingCounts.get(cleanHeading) ?? 0) + 1);
      }
    }
  }
  const noSubjectHeadingSeen = new Map<string, number>();
  for (const { sentence, block, definitions, blockIndex } of pending) {
    const heading = block.heading;
    const cleanHeading = heading ? stripMarkdownNoise(heading) : '';
    const conceptName = cleanHeading || sourceTitle.trim() || '原文要点';
    const subject = definitionSubject(sentence.text);
    let question: string;
    if (subject) {
      question = `关于「${Array.from(subject).slice(0, 32).join('')}」，原文如何定义或说明？`;
    } else if (cleanHeading) {
      const seen = (noSubjectHeadingSeen.get(cleanHeading) ?? 0) + 1;
      noSubjectHeadingSeen.set(cleanHeading, seen);
      const suffix = (noSubjectHeadingCounts.get(cleanHeading) ?? 0) > 1 ? `（要点 ${seen}）` : '';
      question = `「${cleanHeading}」一节的核心要点是什么？${suffix}`;
    } else {
      question = `请概括「${shortTitle || '原文'}」中第 ${blockIndex} 段的核心要点。`;
    }
    const around = contextAround(content, sentence.start, sentence.end);
    candidates.push({
      conceptName: Array.from(conceptName).slice(0, 48).join(''),
      question,
      answer: sentence.text,
      quoteExact: content.slice(sentence.start, sentence.end),
      prefix: around.prefix,
      suffix: around.suffix,
      startUtf16: sentence.start,
      endUtf16: sentence.end,
      heading,
      locator: block.locator,
      definition: definitions.length > 0,
    });
  }
  const hasDefinitions = candidates.some((candidate) => candidate.definition);
  const selected = hasDefinitions ? candidates.filter((candidate) => candidate.definition) : candidates;
  const seen = new Set<string>();
  const output: ExtractedSourceCard[] = [];
  for (const { definition: _definition, ...candidate } of selected) {
    const key = candidate.question.replace(/\s+/g, '').toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(candidate);
    if (output.length === 12) break;
  }
  return output;
}
