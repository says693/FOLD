import { extractClozeAnswers, hasCloze, renderClozeMaskText } from './cloze';
import type { PracticeCardItem } from './types';

export interface QuizChoice {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface MultipleChoiceQuestion {
  cardId: string;
  promptText: string;
  choices: QuizChoice[];
  correctChoiceId: string;
}

const ANSWER_LABEL_LIMIT = 140;

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clampCodePoints(text: string, limit: number, addEllipsis: boolean): string {
  const codePoints = Array.from(text.trim());
  if (codePoints.length <= limit) return codePoints.join('').trim();
  const visibleLimit = addEllipsis ? Math.max(0, limit - 1) : limit;
  const truncated = codePoints.slice(0, visibleLimit).join('').trim();
  return addEllipsis ? `${truncated}…` : truncated;
}

export function extractQuizAnswerLabel(
  card: Pick<PracticeCardItem, 'question' | 'answer'>,
): string {
  if (hasCloze(card.question)) {
    const answers = extractClozeAnswers(card.question)
      .map(collapseWhitespace)
      .filter(Boolean);
    if (answers.length > 0) {
      return clampCodePoints(answers.join(' / '), ANSWER_LABEL_LIMIT, false);
    }
  }

  return clampCodePoints(collapseWhitespace(card.answer), ANSWER_LABEL_LIMIT, true);
}

function normalizeAnswer(label: string): string {
  return label.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}

interface AnswerOption {
  text: string;
  isCorrect: boolean;
}

export function buildMultipleChoiceQuestion(
  target: PracticeCardItem,
  pool: PracticeCardItem[],
  seed?: number,
): MultipleChoiceQuestion | null {
  const targetLabel = extractQuizAnswerLabel(target);
  const normalizedTarget = normalizeAnswer(targetLabel);
  if (!normalizedTarget) return null;

  const targetTags = new Set((target.tags ?? []).map((tag) => tag.trim().toLocaleLowerCase()).filter(Boolean));
  const candidates = new Map<string, { text: string; score: number }>();

  for (const card of pool) {
    if (card.cardId === target.cardId) continue;
    const text = extractQuizAnswerLabel(card);
    const normalized = normalizeAnswer(text);
    if (!normalized || normalized === normalizedTarget) continue;

    const sharesTag = (card.tags ?? []).some((tag) => targetTags.has(tag.trim().toLocaleLowerCase()));
    const sharesSource = Boolean(target.sourceId && card.sourceId === target.sourceId);
    const score = (sharesSource ? 2 : 0) + (sharesTag ? 1 : 0);
    const current = candidates.get(normalized);
    if (!current || score > current.score) candidates.set(normalized, { text, score });
  }

  if (candidates.size < 3) return null;

  const distractors = Array.from(candidates.values())
    .sort((left, right) => right.score - left.score)
    .slice(0, 3);
  const options: AnswerOption[] = [
    { text: targetLabel, isCorrect: true },
    ...distractors.map(({ text }) => ({ text, isCorrect: false })),
  ];

  const random = createRandom(seed ?? hashString(target.cardId));
  for (let index = options.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [options[index], options[swapIndex]] = [options[swapIndex], options[index]];
  }

  let correctChoiceId = '';
  const choices = options.map((option, index) => {
    const id = `choice-${index}`;
    if (option.isCorrect) correctChoiceId = id;
    return { id, text: option.text, isCorrect: option.isCorrect };
  });

  return {
    cardId: target.cardId,
    promptText: hasCloze(target.question)
      ? renderClozeMaskText(target.question)
      : target.question,
    choices,
    correctChoiceId,
  };
}
