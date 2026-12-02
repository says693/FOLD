import {
  hasCloze,
  parseClozeSegments,
  renderClozeMaskText,
  stripClozeToPlainAnswer,
} from './cloze';
import { redactSecretText } from './export';

export type PrintSheetMode = 'study' | 'quiz_blank';
export type PrintSheetCard = {
  conceptName: string;
  question: string;
  answer: string;
  tags?: string[];
  sourceTitle?: string | null;
  mistakeNote?: string | null;
};
export type PrintSheetOptions = {
  title: string;
  mode: PrintSheetMode;
  generatedAt?: string;
  includeTags?: boolean;
  includeSource?: boolean;
  maxCards?: number;
};

export function escapePrintHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

function safeText(text: string): string {
  return escapePrintHtml(redactSecretText(text));
}

function renderStudyQuestion(question: string): string {
  const segments = parseClozeSegments(redactSecretText(question));
  const plainQuestion = segments
    .map((segment) => segment.type === 'text' ? segment.value : segment.answer).join('');
  // Cloze boundaries can split a credential prefix from its value.
  if (redactSecretText(plainQuestion) !== plainQuestion) return safeText(plainQuestion);
  return segments.map((segment) => (
    segment.type === 'text'
      ? safeText(segment.value)
      : `<span class="cloze-reveal">${safeText(segment.answer)}</span>`
  )).join('');
}

function renderCardNotes(card: PrintSheetCard, options: PrintSheetOptions): string {
  const tags = options.includeTags && card.tags?.length
    ? `<p class="metadata">标签：${card.tags.map(safeText).join(' · ')}</p>` : '';
  const source = options.includeSource && card.sourceTitle
    ? `<p class="metadata">来源：${safeText(card.sourceTitle)}</p>` : '';
  const mistake = card.mistakeNote
    ? `<p class="mistake-note">易错点：${safeText(card.mistakeNote)}</p>` : '';
  return tags + source + mistake;
}

function renderAnswer(card: PrintSheetCard): string {
  return safeText(stripClozeToPlainAnswer(redactSecretText(card.answer)));
}

export function buildPrintableStudySheetHtml(
  cards: PrintSheetCard[], options: PrintSheetOptions,
): string {
  const requestedLimit = options.maxCards ?? 200;
  const limit = Number.isNaN(requestedLimit)
    ? 200 : Math.min(500, Math.max(1, Math.trunc(requestedLimit)));
  const selected = cards.slice(0, limit);
  const title = safeText(options.title);
  const generatedAt = safeText(options.generatedAt ?? new Date().toISOString());
  const quiz = options.mode === 'quiz_blank';

  const questions = selected.map((card, index) => {
    if (quiz) {
      // Keep all answer-bearing metadata out of the detachable question pages.
      const redactedQuestion = redactSecretText(card.question);
      const question = hasCloze(redactedQuestion)
        ? renderClozeMaskText(redactedQuestion) : redactedQuestion;
      return `<article class="quiz-card"><h2>第 ${index + 1} 题</h2>
<p class="question">${safeText(question)}</p>
<div class="writing-lines" aria-label="作答区"><div></div><div></div><div></div></div></article>`;
    }
    return `<article class="study-card"><h2>${index + 1}. ${safeText(card.conceptName)}</h2>
<p class="question">${renderStudyQuestion(card.question)}</p>
<p class="answer"><strong>参考答案：</strong>${renderAnswer(card)}</p>
${renderCardNotes(card, options)}</article>`;
  }).join('\n');

  const answerKey = quiz ? `<section class="answer-key"><h2>参考答案</h2>
${selected.map((card, index) => `<article class="key-card"><h3>${index + 1}. ${safeText(card.conceptName)}</h3>
${hasCloze(card.question) ? `<p class="completed-question">${safeText(stripClozeToPlainAnswer(redactSecretText(card.question)))}</p>` : ''}
<p class="answer">${renderAnswer(card)}</p>${renderCardNotes(card, options)}</article>`).join('\n')}
</section>` : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
@page { size: A4; margin: 16mm; }
* { box-sizing: border-box; }
body { margin: 0 auto; padding: 12mm; max-width: 210mm; color: #222;
  background: #fff; font: 11pt/1.65 system-ui, sans-serif; overflow-wrap: anywhere; }
header { border-bottom: 1pt solid #555; margin-bottom: 7mm; padding-bottom: 4mm; }
h1 { font-size: 20pt; margin: 0 0 2mm; }
h2 { font-size: 12pt; margin: 0 0 2mm; }
h3 { font-size: 11pt; margin: 0 0 2mm; }
p { margin: 1.5mm 0; white-space: pre-wrap; }
.sheet-meta, .metadata { color: #555; font-size: 9pt; }
.study-card, .quiz-card, .key-card { break-inside: avoid; page-break-inside: avoid;
  margin-bottom: 6mm; padding-bottom: 4mm; border-bottom: .5pt solid #bbb; }
.question { font-weight: 500; }
.cloze-reveal { text-decoration: underline; text-underline-offset: 3px; font-weight: 600; }
.mistake-note { border-left: 2pt solid #888; padding-left: 3mm; font-size: 10pt; }
.writing-lines { margin-top: 4mm; }
.writing-lines div { height: 9mm; border-bottom: .5pt solid #aaa; }
.answer-key { page-break-before: always; break-before: page; }
.answer-key > h2 { font-size: 18pt; margin-bottom: 6mm; }
@media print {
  body { max-width: none; padding: 0; }
  h1, h2, h3 { break-after: avoid; }
  .study-card, .quiz-card, .key-card { box-shadow: none; }
}
</style>
</head>
<body>
<header><h1>${title}</h1><p class="sheet-meta">${quiz ? '盲测练习卷' : '离线学习单'} · ${selected.length} 张卡片 · ${generatedAt}</p></header>
<main><section class="${quiz ? 'questions' : 'study-cards'}">${questions}</section>
${answerKey}</main>
</body>
</html>`;
}
