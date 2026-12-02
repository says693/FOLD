import { stripClozeToPlainAnswer } from './cloze';
import type { CardSummary } from './types';

export interface DuplicateGroup {
  id: string;
  keepCardId: string;
  duplicateCardIds: string[];
  similarity: number;
  reason: 'exact' | 'similar';
  cards: CardSummary[];
}

const MAX_COMPARISON_CARDS = 400;
type CardWithCreatedAt = CardSummary & { createdAt?: string };

interface PairMatch {
  left: number;
  right: number;
  similarity: number;
  reason: 'exact' | 'similar';
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function normalizeQuestion(question: string): string {
  return stripClozeToPlainAnswer(question)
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
  let intersection = 0;
  for (const bigram of left) {
    if (right.has(bigram)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function statusRank(status: CardSummary['status']): number {
  if (status === 'active') return 3;
  if (status === 'draft') return 2;
  if (status === 'paused') return 1;
  return 0;
}

function creationTime(card: CardSummary): number {
  const createdAt = (card as CardWithCreatedAt).createdAt;
  return timestamp(createdAt ?? card.updatedAt);
}

function compareKeepPriority(left: CardSummary, right: CardSummary): number {
  const statusDifference = statusRank(right.status) - statusRank(left.status);
  if (statusDifference !== 0) return statusDifference;

  const sourceDifference = Number(Boolean(right.sourceTitle)) - Number(Boolean(left.sourceTitle));
  if (sourceDifference !== 0) return sourceDifference;

  const timeDifference = creationTime(left) - creationTime(right);
  if (timeDifference !== 0) return timeDifference;
  return left.id.localeCompare(right.id);
}

function recentCards(cards: CardSummary[]): CardSummary[] {
  const nonArchived = cards.filter((card) => card.status !== 'archived');
  if (nonArchived.length <= MAX_COMPARISON_CARDS) return nonArchived;
  return nonArchived
    .map((card, index) => ({ card, index }))
    .sort((left, right) => {
      const recencyDifference = timestamp(right.card.updatedAt) - timestamp(left.card.updatedAt);
      return recencyDifference || left.index - right.index;
    })
    .slice(0, MAX_COMPARISON_CARDS)
    .map(({ card }) => card);
}

export function findDuplicateCardGroups(
  cards: CardSummary[],
  threshold = 0.78,
): DuplicateGroup[] {
  const comparisonCards = recentCards(cards);
  const normalizedQuestions = comparisonCards.map((card) => normalizeQuestion(card.question));
  const bigrams = normalizedQuestions.map((question) => characterBigrams(question));
  const parents = comparisonCards.map((_, index) => index);
  const ranks = comparisonCards.map(() => 0);

  const find = (index: number): number => {
    if (parents[index] !== index) parents[index] = find(parents[index]);
    return parents[index];
  };

  const union = (left: number, right: number): void => {
    let leftRoot = find(left);
    let rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    if (ranks[leftRoot] < ranks[rightRoot]) [leftRoot, rightRoot] = [rightRoot, leftRoot];
    parents[rightRoot] = leftRoot;
    if (ranks[leftRoot] === ranks[rightRoot]) ranks[leftRoot] += 1;
  };

  const matches: PairMatch[] = [];
  for (let left = 0; left < comparisonCards.length; left += 1) {
    const leftQuestion = normalizedQuestions[left];
    if (!leftQuestion) continue;
    for (let right = left + 1; right < comparisonCards.length; right += 1) {
      const rightQuestion = normalizedQuestions[right];
      if (!rightQuestion) continue;

      if (leftQuestion === rightQuestion) {
        matches.push({ left, right, similarity: 1, reason: 'exact' });
        union(left, right);
        continue;
      }

      if (leftQuestion.length < 6 || rightQuestion.length < 6) continue;
      const similarity = jaccard(bigrams[left], bigrams[right]);
      if (similarity >= threshold) {
        matches.push({ left, right, similarity, reason: 'similar' });
        union(left, right);
      }
    }
  }

  const membersByRoot = new Map<number, CardSummary[]>();
  for (let index = 0; index < comparisonCards.length; index += 1) {
    const root = find(index);
    const members = membersByRoot.get(root) ?? [];
    members.push(comparisonCards[index]);
    membersByRoot.set(root, members);
  }

  const matchesByRoot = new Map<number, PairMatch[]>();
  for (const match of matches) {
    const root = find(match.left);
    const groupMatches = matchesByRoot.get(root) ?? [];
    groupMatches.push(match);
    matchesByRoot.set(root, groupMatches);
  }

  const groups: DuplicateGroup[] = [];
  for (const [root, members] of membersByRoot) {
    if (members.length < 2) continue;
    const groupMatches = matchesByRoot.get(root) ?? [];
    const prioritizedCards = [...members].sort(compareKeepPriority);
    const keepCard = prioritizedCards[0];
    const duplicateCards = prioritizedCards.slice(1);
    const ids = members.map((card) => card.id).sort();
    const hasExactMatch = groupMatches.some((match) => match.reason === 'exact');
    groups.push({
      id: `duplicate-${ids.join(':')}`,
      keepCardId: keepCard.id,
      duplicateCardIds: duplicateCards.map((card) => card.id),
      similarity: Math.max(...groupMatches.map((match) => match.similarity)),
      reason: hasExactMatch ? 'exact' : 'similar',
      cards: prioritizedCards,
    });
  }

  return groups.sort((left, right) => {
    const reasonDifference = Number(right.reason === 'exact') - Number(left.reason === 'exact');
    if (reasonDifference !== 0) return reasonDifference;
    const similarityDifference = right.similarity - left.similarity;
    if (similarityDifference !== 0) return similarityDifference;
    const sizeDifference = right.cards.length - left.cards.length;
    if (sizeDifference !== 0) return sizeDifference;
    return left.id.localeCompare(right.id);
  });
}
