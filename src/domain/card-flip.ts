import { hasCloze, stripClozeToPlainAnswer } from './cloze';
import { normalizeTags } from './batch-cards';

export interface ReversedCardDraft {
  conceptName: string;
  question: string;
  answer: string;
  tags: string[];
  hasClozeWarning: boolean;
  warning: string | null;
}

export type BuildReversedCardResult =
  | { ok: true; draft: ReversedCardDraft }
  | { ok: false; error: string };

export function normalizeFlipKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase()
    .replace(/[?？。.!！:：]+$/u, '')
    .trim();
}

export function buildReversedCardDraft(input: {
  conceptName: string;
  question: string;
  answer: string;
  tags?: string[];
}): BuildReversedCardResult {
  const trimmedQuestion = input.question.trim();
  const trimmedAnswer = input.answer.trim();
  if (!trimmedQuestion || !trimmedAnswer) {
    return { ok: false, error: '题目和答案都不能为空。' };
  }

  const hasClozeWarning = hasCloze(trimmedQuestion);
  const reversedAnswer = hasClozeWarning
    ? stripClozeToPlainAnswer(trimmedQuestion).trim()
    : trimmedQuestion;
  const reversedQuestion = hasClozeWarning
    ? (hasCloze(trimmedAnswer) ? stripClozeToPlainAnswer(trimmedAnswer) : trimmedAnswer).trim()
    : trimmedAnswer;

  if (!reversedQuestion || !reversedAnswer) {
    return { ok: false, error: '挖空展开后题目或答案为空，无法生成反向卡。' };
  }

  const trimmedConcept = input.conceptName.trim();
  const conceptName = !trimmedConcept
    ? '反向卡片'
    : trimmedConcept.endsWith('（反向）')
      ? trimmedConcept.slice(0, -4).trim() || '（反向）'
      : `${trimmedConcept}（反向）`;

  return {
    ok: true,
    draft: {
      conceptName,
      question: reversedQuestion,
      answer: reversedAnswer,
      tags: normalizeTags(input.tags),
      hasClozeWarning,
      warning: hasClozeWarning
        ? '原题包含挖空语法，生成反向卡时已自动展开为普通问答，创建后可按需微调。'
        : null,
    },
  };
}

export function isDuplicateReversedCard(
  candidateQuestion: string,
  existingQuestions: readonly string[],
): boolean {
  const candidate = normalizeFlipKey(candidateQuestion);
  return candidate !== '' && existingQuestions.some((question) => normalizeFlipKey(question) === candidate);
}
