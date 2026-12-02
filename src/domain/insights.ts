import { addDaysIso } from './scheduler';
import { buildMistakeEntries } from './mistakes';
import { computeRetentionAnalytics } from './retention';
import type {
  AttemptRecord,
  CardRecord,
  ConceptRecord,
  HeatmapCell,
  LearningInsights,
  ReviewRecord,
  SourceRecord,
} from './types';

function dateLabel(date: string, offset: number): string {
  if (offset === 0) return '今天';
  if (offset === 1) return '明天';
  const [, month = '', day = ''] = date.split('-');
  return `${month}/${day}`;
}

export function computeLearningInsights(
  concepts: ConceptRecord[],
  cards: CardRecord[],
  sources: SourceRecord[],
  localDate: string,
  reviews: ReviewRecord[] = [],
  attempts: AttemptRecord[] = [],
  timezone?: string,
): LearningInsights {
  const nonArchivedCards = cards.filter((card) => card.archivedAt === null && card.status !== 'archived');
  const activeCards = nonArchivedCards.filter((card) => card.status === 'active');
  const draftCount = nonArchivedCards.filter((card) => card.status === 'draft').length;
  const pausedCount = nonArchivedCards.filter((card) => card.status === 'paused').length;
  const activeConceptIds = new Set(activeCards.map((card) => card.conceptId));
  const activeOrPausedConceptIds = new Set(
    nonArchivedCards
      .filter((card) => card.status === 'active' || card.status === 'paused')
      .map((card) => card.conceptId),
  );
  const activeConcepts = concepts.filter(
    (concept) => concept.archivedAt === null && activeConceptIds.has(concept.id),
  );
  const masteryConcepts = concepts.filter(
    (concept) => concept.archivedAt === null && activeOrPausedConceptIds.has(concept.id),
  );

  const mastery: LearningInsights['mastery'] = {
    fresh: 0,
    consolidating: 0,
    mastered: 0,
    weak: 0,
    total: masteryConcepts.length,
  };
  for (const concept of masteryConcepts) {
    if (concept.state === 'relearning' || concept.lapses >= 2) {
      mastery.weak += 1;
    } else if (concept.state === 'new') {
      mastery.fresh += 1;
    } else if (concept.state === 'review' && concept.intervalDays >= 21) {
      mastery.mastered += 1;
    } else {
      mastery.consolidating += 1;
    }
  }

  const next7 = Array.from({ length: 7 }, (_, offset) => {
    const date = addDaysIso(localDate, offset);
    const count = activeConcepts.filter((concept) => {
      if (offset === 0) return concept.dueOn !== null && concept.dueOn <= localDate;
      return concept.dueOn === date;
    }).length;
    return { date, label: dateLabel(date, offset), count };
  });

  const sourceById = new Map(
    sources.filter((source) => source.archivedAt === null).map((source) => [source.id, source]),
  );
  const conceptById = new Map(concepts.map((concept) => [concept.id, concept]));
  const countBySource = new Map<string, number>();
  for (const card of activeCards) {
    const concept = conceptById.get(card.conceptId);
    const sourceId = concept?.sourceId;
    if (sourceId && sourceById.has(sourceId)) {
      countBySource.set(sourceId, (countBySource.get(sourceId) ?? 0) + 1);
    }
  }
  const practiceSources = [...countBySource.entries()]
    .map(([id, count]) => ({ id, title: sourceById.get(id)?.title ?? '', count }))
    .sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));

  const reviewsByDate = new Map<string, number>();
  for (const review of reviews) {
    reviewsByDate.set(review.localDate, (reviewsByDate.get(review.localDate) ?? 0) + 1);
  }
  const heatmap: HeatmapCell[] = Array.from({ length: 84 }, (_, index) => {
    const date = addDaysIso(localDate, index - 83);
    const count = reviewsByDate.get(date) ?? 0;
    const level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4;
    return { date, count, level };
  });
  const retention = computeRetentionAnalytics(reviews, undefined, timezone);

  return {
    localDate,
    activeCardCount: activeCards.length,
    draftCount,
    pausedCount,
    weakCount: mastery.weak,
    overdueCount: activeConcepts.filter(
      (concept) => concept.dueOn !== null && concept.dueOn < localDate,
    ).length,
    mastery,
    next7,
    practiceSources,
    heatmap,
    mistakeCount: buildMistakeEntries({ cards, revisions: [], concepts, sources, attempts }).length,
    retention,
  };
}
