import { lintCardDraft, type CardLintCode } from './card-linter';
import type { MistakeEntry } from './types';

export type LeechSeverity = 'critical' | 'watch';
export type LeechAction = 'split' | 'rewrite' | 'pause';

export interface LeechItem {
  entry: MistakeEntry;
  severity: LeechSeverity;
  score: number;
  recommendedAction: LeechAction;
  reasons: string[];
  advice: string;
  lintCodes: CardLintCode[];
}

export interface LeechReport {
  totalLeeches: number;
  criticalCount: number;
  watchCount: number;
  items: LeechItem[];
}

const SPLIT_CODES = new Set<CardLintCode>(['multi_part_question', 'answer_too_long', 'question_too_long']);
const REWRITE_CODES = new Set<CardLintCode>([
  'answer_in_question', 'unclosed_cloze', 'cloze_hint_leaks_answer', 'yes_no_answer',
]);

const lintReasons: Record<CardLintCode, string> = {
  unclosed_cloze: '挖空语法未闭合',
  cloze_hint_leaks_answer: '挖空提示包含答案',
  answer_in_question: '答案已出现在题干中',
  question_too_long: '题干过长',
  answer_too_long: '答案过长',
  multi_part_question: '题干包含多个问题',
  yes_no_answer: '答案只有判断词',
};

function threshold(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : fallback;
}

function actionFor(codes: readonly CardLintCode[], lapses: number): LeechAction {
  if (codes.some((code) => SPLIT_CODES.has(code))) return 'split';
  if (codes.some((code) => REWRITE_CODES.has(code))) return 'rewrite';
  return lapses >= 5 ? 'pause' : 'rewrite';
}

function adviceFor(action: LeechAction): string {
  if (action === 'split') return '拆成几张只考查一个知识点的短卡。';
  if (action === 'pause') return '先暂停这张卡，补齐理解后再恢复复习。';
  return '改写题干或答案，让问题更明确并能主动回忆。';
}

function makeReasons(entry: MistakeEntry, lintCodes: readonly CardLintCode[]): string[] {
  const reasons: string[] = [];
  if (entry.lapses > 0) reasons.push(`遗忘 ${entry.lapses} 次`);
  if (entry.wrongCount > 0) reasons.push(`判错 ${entry.wrongCount} 次`);
  if (entry.state === 'relearning') reasons.push('处于重学状态');
  for (const code of lintCodes) reasons.push(lintReasons[code]);
  return reasons;
}

export function detectLeeches(
  entries: readonly MistakeEntry[],
  options: { minLapses?: number; minWrong?: number } = {},
): LeechReport {
  const minLapses = threshold(options.minLapses, 3);
  const minWrong = threshold(options.minWrong, 3);
  const items = entries
    .filter((entry) => entry.lapses >= minLapses
      || entry.wrongCount >= minWrong
      || (entry.lapses >= 2 && entry.state === 'relearning'))
    .map((entry): LeechItem => {
      const lintCodes = lintCardDraft({ question: entry.question, answer: entry.answer }).map((issue) => issue.code);
      const severity: LeechSeverity = entry.lapses >= 5
        || entry.wrongCount >= 4
        || (entry.lapses >= 3 && entry.wrongCount >= 2)
        ? 'critical'
        : 'watch';
      return {
        entry,
        severity,
        score: entry.lapses * 2 + entry.wrongCount * 3 + entry.partialCount
          + (entry.state === 'relearning' ? 2 : 0),
        recommendedAction: actionFor(lintCodes, entry.lapses),
        reasons: makeReasons(entry, lintCodes),
        advice: adviceFor(actionFor(lintCodes, entry.lapses)),
        lintCodes,
      };
    })
    .sort((left, right) => {
      if (left.severity !== right.severity) return left.severity === 'critical' ? -1 : 1;
      if (left.score !== right.score) return right.score - left.score;
      return left.entry.cardId.localeCompare(right.entry.cardId);
    });
  const criticalCount = items.filter((item) => item.severity === 'critical').length;

  return {
    totalLeeches: items.length,
    criticalCount,
    watchCount: items.length - criticalCount,
    items,
  };
}
