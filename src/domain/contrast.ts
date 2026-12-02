import { stripClozeToPlainAnswer } from './cloze';
import type { PracticeCardItem } from './types';

export type ConfusedPairReason = 'similar_question' | 'shared_tag' | 'same_source';

export interface ConfusedCardPair {
  id: string;
  cardA: PracticeCardItem;
  cardB: PracticeCardItem;
  score: number;
  reason: ConfusedPairReason;
  sharedKeywords: string[];
  sharedTags: string[];
}

const MAX_COMPARISON_CARDS = 250;
const KEYWORD_LIMIT = 4;
const STOP_WORDS = new Set([
  'what', 'which', 'where', 'when', 'why', 'how', 'the', 'and', 'for', 'with', 'from', 'into',
  'that', 'this', 'can', 'does', 'are', 'was', 'of', 'in', 'to', 'a', 'an', 'on', 'by', 'is',
  'it', 'as', 'or', 'at', 'be', 'do', 'general', 'concept', 'card', 'question', 'answer',
  '的', '是', '了', '么是', '什么', '如何', '为什么', '怎么', '怎样', '是否', '可以', '请问',
  '哪些', '哪个', '能否', '关于', '进行',
]);

interface IndexedCard {
  card: PracticeCardItem;
  originalIndex: number;
}

interface AnalyzedCard extends IndexedCard {
  normalizedQuestion: string;
  normalizedAnswer: string;
  questionBigrams: Set<string>;
  keywords: string[];
  keywordSet: Set<string>;
  tags: Map<string, string>;
  lapseCount: number;
}

function normalizeText(value: string): string {
  return stripClozeToPlainAnswer(value)
    .toLocaleLowerCase()
    .replace(/[\p{P}\s]/gu, '');
}

function characterBigrams(text: string): Set<string> {
  const characters = Array.from(text);
  const bigrams = new Set<string>();
  for (let index = 0; index < characters.length - 1; index += 1) {
    bigrams.add(`${characters[index]}${characters[index + 1]}`);
  }
  return bigrams;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const value of left) {
    if (right.has(value)) intersection += 1;
  }
  return intersection / (left.size + right.size - intersection);
}

function meaningfulTerms(value: string): string[] {
  const text = stripClozeToPlainAnswer(value).toLocaleLowerCase();
  const matches = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[\p{L}\p{N}]+/gu) ?? [];
  const terms: string[] = [];

  for (const match of matches) {
    const characters = Array.from(match);
    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u.test(match)) {
      for (let index = 0; index < characters.length - 1; index += 1) {
        const term = `${characters[index]}${characters[index + 1]}`;
        if (!STOP_WORDS.has(term) && !terms.includes(term)) terms.push(term);
      }
    } else if (characters.length >= 2 && !STOP_WORDS.has(match) && !terms.includes(match)) {
      terms.push(match);
    }
  }

  return terms;
}

function sharedKeywords(left: AnalyzedCard, right: AnalyzedCard): string[] {
  return left.keywords
    .filter((keyword) => right.keywordSet.has(keyword))
    .slice(0, KEYWORD_LIMIT);
}

function normalizedTags(card: PracticeCardItem): Map<string, string> {
  const tags = new Map<string, string>();
  for (const tag of card.tags ?? []) {
    const normalized = tag.trim().toLocaleLowerCase();
    if (normalized && !tags.has(normalized)) tags.set(normalized, tag.trim());
  }
  return tags;
}

function sharedTags(left: AnalyzedCard, right: AnalyzedCard): string[] {
  return [...left.tags.entries()]
    .filter(([normalized]) => right.tags.has(normalized))
    .map(([, readable]) => readable)
    .sort((leftTag, rightTag) => leftTag.localeCompare(rightTag));
}

function lapseCount(card: PracticeCardItem): number {
  return Number.isFinite(card.lapses) ? Math.max(0, card.lapses) : 0;
}

function deduplicateAndLimit(cards: PracticeCardItem[]): IndexedCard[] {
  const seen = new Set<string>();
  const unique: IndexedCard[] = [];

  cards.forEach((card, originalIndex) => {
    if (seen.has(card.cardId)) return;
    seen.add(card.cardId);
    unique.push({ card, originalIndex });
  });

  return unique
    .sort((left, right) => lapseCount(right.card) - lapseCount(left.card) || left.originalIndex - right.originalIndex)
    .slice(0, MAX_COMPARISON_CARDS);
}

function analyzeCard(indexedCard: IndexedCard): AnalyzedCard {
  const { card } = indexedCard;
  const keywords = [
    ...meaningfulTerms(card.question),
    ...meaningfulTerms(card.conceptName),
  ].filter((keyword, index, all) => all.indexOf(keyword) === index);

  return {
    ...indexedCard,
    normalizedQuestion: normalizeText(card.question),
    normalizedAnswer: normalizeText(card.answer),
    questionBigrams: characterBigrams(normalizeText(card.question)),
    keywords,
    keywordSet: new Set(keywords),
    tags: normalizedTags(card),
    lapseCount: lapseCount(card),
  };
}

function sameSource(left: PracticeCardItem, right: PracticeCardItem): boolean {
  return left.sourceId !== null && left.sourceId.length > 0 && left.sourceId === right.sourceId;
}

function pairScore(
  questionSimilarity: number,
  tagCount: number,
  isSameSource: boolean,
  keywordCount: number,
  totalLapses: number,
): number {
  const lapseRiskBonus = totalLapses > 0 ? 0.12 + Math.min(totalLapses, 4) * 0.015 : 0;
  return Math.min(
    1,
    questionSimilarity * 0.6
      + Math.min(tagCount, 2) * 0.06
      + (isSameSource ? 0.08 : 0)
      + Math.min(keywordCount, KEYWORD_LIMIT) * 0.03
      + lapseRiskBonus,
  );
}

export function findConfusedCardPairs(
  cards: PracticeCardItem[],
  maxPairs = 12,
): ConfusedCardPair[] {
  const comparisonCards = deduplicateAndLimit(cards).map(analyzeCard);
  const pairs: ConfusedCardPair[] = [];

  for (let leftIndex = 0; leftIndex < comparisonCards.length; leftIndex += 1) {
    const left = comparisonCards[leftIndex];
    if (!left.normalizedQuestion) continue;

    for (let rightIndex = leftIndex + 1; rightIndex < comparisonCards.length; rightIndex += 1) {
      const right = comparisonCards[rightIndex];
      if (!right.normalizedQuestion || left.normalizedAnswer === right.normalizedAnswer) continue;

      const questionSimilarity = jaccard(left.questionBigrams, right.questionBigrams);
      if (questionSimilarity >= 0.85) continue;

      const tags = sharedTags(left, right);
      const keywords = sharedKeywords(left, right);
      const isSameSource = sameSource(left.card, right.card);
      const sameConcept = left.card.conceptId === right.card.conceptId;
      const hasContextSignal = (tags.length > 0 && (isSameSource || keywords.length > 0 || sameConcept))
        || (keywords.length > 0 && (isSameSource || sameConcept));

      if (questionSimilarity < 0.22 && !hasContextSignal) continue;

      const orderedCards = [left.card, right.card].sort((cardA, cardB) => cardA.cardId.localeCompare(cardB.cardId));
      const reason: ConfusedPairReason = questionSimilarity >= 0.22
        ? 'similar_question'
        : tags.length > 0
          ? 'shared_tag'
          : 'same_source';
      const totalLapses = left.lapseCount + right.lapseCount;

      pairs.push({
        id: orderedCards.map((card) => card.cardId).join('::'),
        cardA: orderedCards[0],
        cardB: orderedCards[1],
        score: pairScore(questionSimilarity, tags.length, isSameSource, keywords.length, totalLapses),
        reason,
        sharedKeywords: keywords,
        sharedTags: tags,
      });
    }
  }

  const limit = Math.max(0, Math.floor(maxPairs));
  return pairs
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, limit);
}
