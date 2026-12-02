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

function hasEmptyClozePayload(text: string): boolean {
  const clozes = text.matchAll(/\{\{([\s\S]*?)\}\}/gu);
  for (const [, inner] of clozes) {
    if (inner.trim() === '') return true;
    const indexed = /^\s*c\d+::([\s\S]*)$/iu.exec(inner);
    if (indexed && indexed[1].split('::', 1)[0].trim() === '') return true;
  }
  return false;
}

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
  if (hasEmptyClozePayload(trimmedQuestion) || hasEmptyClozePayload(trimmedAnswer)) {
    return { ok: false, error: '题目或答案包含空的挖空占位，请先补充内容后再生成反向卡。' };
  }
  if (!trimmedQuestion || !trimmedAnswer) {
    return { ok: false, error: '题目和答案都不能为空。' };
  }

  const questionHasCloze = hasCloze(trimmedQuestion);
  const answerHasCloze = hasCloze(trimmedAnswer);
  const reversedAnswer = (questionHasCloze ? stripClozeToPlainAnswer(trimmedQuestion) : trimmedQuestion).trim();
  const reversedQuestion = (answerHasCloze ? stripClozeToPlainAnswer(trimmedAnswer) : trimmedAnswer).trim();
  const hasClozeWarning = questionHasCloze || answerHasCloze;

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
        ? '原卡包含挖空语法，生成反向卡时已自动展开为普通问答，创建后可按需微调。'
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
