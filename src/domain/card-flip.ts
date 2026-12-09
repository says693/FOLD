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

function hasInvalidOrEmptyCloze(text: string): boolean {
  let depth = 0;
  let contentStart = -1;

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '{' && text[index + 1] === '{') {
      if (depth > 0) return true;
      depth = 1;
      contentStart = index + 2;
      index += 1;
    } else if (text[index] === '}' && text[index + 1] === '}') {
      if (depth === 0) return true;
      const inner = text.slice(contentStart, index);
      if (inner.trim() === '') return true;
      const indexed = /^\s*c([1-9]\d*)::([\s\S]*)$/iu.exec(inner);
      if (indexed && indexed[2].split('::', 1)[0].trim() === '') return true;
      if (!indexed && inner.includes('::') && inner.split('::', 1)[0].trim() === '') return true;
      depth = 0;
      contentStart = -1;
      index += 1;
    }
  }

  return depth !== 0;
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
  if (hasInvalidOrEmptyCloze(trimmedQuestion) || hasInvalidOrEmptyCloze(trimmedAnswer)) {
    return { ok: false, error: '题目或答案的挖空语法无效或内容为空，请检查配对的 {{…}} 和非空答案。' };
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
