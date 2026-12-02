import {
  hasCloze,
  isSafeClozeHint,
  parseClozeSegments,
  stripClozeToPlainAnswer,
} from './cloze';

export type CardLintSeverity = 'warn' | 'info';
export type CardLintCode =
  | 'unclosed_cloze'
  | 'cloze_hint_leaks_answer'
  | 'answer_in_question'
  | 'question_too_long'
  | 'answer_too_long'
  | 'multi_part_question'
  | 'yes_no_answer';

export type CardLintIssue = {
  code: CardLintCode;
  severity: CardLintSeverity;
  message: string;
  suggestion: string;
};

export type DeckHealthSummary = {
  totalCards: number;
  cleanCards: number;
  warnCards: number;
  topIssueCode: CardLintCode | null;
};

// Declaration order also resolves equally frequent issues in deck summaries.
const ISSUE_ORDER: CardLintCode[] = [
  'unclosed_cloze',
  'cloze_hint_leaks_answer',
  'answer_in_question',
  'question_too_long',
  'answer_too_long',
  'multi_part_question',
  'yes_no_answer',
];

function hasUnclosedCloze(question: string): boolean {
  let depth = 0;
  for (const match of question.matchAll(/\{\{|\}\}/g)) {
    if (match[0] === '{{') depth += 1;
    else if (depth > 0) depth -= 1;
  }
  return depth > 0;
}

function normalizeForComparison(text: string): string {
  return text.toLowerCase().replace(/[\p{P}\s]/gu, '');
}

export function lintCardDraft(input: { question: string; answer: string }): CardLintIssue[] {
  const { question, answer } = input;
  const issues: CardLintIssue[] = [];
  const segments = parseClozeSegments(question);
  const allAnswers = segments.filter((segment) => segment.type === 'cloze').map((segment) => segment.answer);

  if (hasUnclosedCloze(question)) {
    issues.push({
      code: 'unclosed_cloze', severity: 'warn',
      message: '挖空标记缺少闭合括号。',
      suggestion: '为每个 {{ 补上对应的 }}，再预览问题。',
    });
  }
  if (segments.some((segment) => segment.type === 'cloze'
    && segment.raw.endsWith('}}') && segment.hint
    && !isSafeClozeHint(segment.hint, allAnswers))) {
    issues.push({
      code: 'cloze_hint_leaks_answer', severity: 'warn',
      message: '挖空提示包含答案或无法提供有效提示。',
      suggestion: '改用类别、词性等提示，不要在提示中重复答案。',
    });
  }

  if (!hasCloze(question)) {
    const normalizedAnswer = normalizeForComparison(stripClozeToPlainAnswer(answer));
    if (Array.from(normalizedAnswer).length >= 4
      && normalizeForComparison(question).includes(normalizedAnswer)) {
      issues.push({
        code: 'answer_in_question', severity: 'warn',
        message: '问题中已经出现完整答案。',
        suggestion: '移除问题中的答案，或把答案部分改为挖空。',
      });
    }
  }
  if (Array.from(question).length > 160) {
    issues.push({
      code: 'question_too_long', severity: 'info',
      message: '问题超过 160 个字符。',
      suggestion: '删去无关背景，让一张卡片只考查一个知识点。',
    });
  }
  if (Array.from(answer).length > 260) {
    issues.push({
      code: 'answer_too_long', severity: 'info',
      message: '答案超过 260 个字符。',
      suggestion: '把答案拆成多张卡片，或改用挖空练习。',
    });
  }
  const outsideCloze = segments
    .map((segment) => segment.type === 'text' ? segment.value : '')
    .join('');
  if ((outsideCloze.match(/[?？]/g)?.length ?? 0) >= 2) {
    issues.push({
      code: 'multi_part_question', severity: 'info',
      message: '一张卡片包含多个问句。',
      suggestion: '把每个问句拆成独立卡片，便于判断是否掌握。',
    });
  }
  if (/^(?:是|否|对|错|yes|no|true|false)$/i.test(answer.trim())) {
    issues.push({
      code: 'yes_no_answer', severity: 'info',
      message: '答案只有判断词，缺少解释。',
      suggestion: '补充判断依据，或把问题改为需要主动回忆的问句。',
    });
  }
  return issues;
}

export function summarizeDeckHealth(
  cards: Array<{ question: string; answer: string }>,
): DeckHealthSummary {
  let cleanCards = 0;
  let warnCards = 0;
  const counts = new Map<CardLintCode, number>();
  for (const card of cards) {
    const issues = lintCardDraft(card);
    if (issues.length === 0) cleanCards += 1;
    if (issues.some((issue) => issue.severity === 'warn')) warnCards += 1;
    for (const issue of issues) counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
  }
  let topIssueCode: CardLintCode | null = null;
  let highestCount = 0;
  for (const code of ISSUE_ORDER) {
    const count = counts.get(code) ?? 0;
    if (count > highestCount) {
      topIssueCode = code;
      highestCount = count;
    }
  }
  return { totalCards: cards.length, cleanCards, warnCards, topIssueCode };
}
