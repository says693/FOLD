import { normalizeTags } from './batch-cards';
import { stripClozeToPlainAnswer } from './cloze';
import { redactSecretText } from './export';
import type {
  AttemptRecord,
  CardRecord,
  CardRevisionRecord,
  ConceptRecord,
  MistakeEntry,
  SourceRecord,
} from './types';

function attemptActivity(attempt: AttemptRecord): string {
  return attempt.confirmedAt ?? attempt.feedbackAt ?? attempt.answeredAt ?? attempt.startedAt;
}

function timestamp(value: string | null): number {
  const parsed = value === null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildMistakeEntries(input: {
  cards: CardRecord[];
  revisions: CardRevisionRecord[];
  concepts: ConceptRecord[];
  sources: SourceRecord[];
  attempts: AttemptRecord[];
  filter?: { tag?: string | null; reason?: 'all' | 'lapses' | 'wrong' };
}): MistakeEntry[] {
  const concepts = new Map(input.concepts.map((concept) => [concept.id, concept]));
  const sources = new Map(input.sources.map((source) => [source.id, source]));
  const revisions = new Map(input.revisions.map((revision) => [revision.id, revision]));
  const latestRevisions = new Map<string, CardRevisionRecord>();
  for (const revision of input.revisions) {
    const previous = latestRevisions.get(revision.cardId);
    if (!previous || revision.revisionNo > previous.revisionNo) {
      latestRevisions.set(revision.cardId, revision);
    }
  }
  const attemptsByCard = new Map<string, AttemptRecord[]>();
  for (const attempt of input.attempts) {
    const attempts = attemptsByCard.get(attempt.cardId) ?? [];
    attempts.push(attempt);
    attemptsByCard.set(attempt.cardId, attempts);
  }
  const tag = normalizeTags(input.filter?.tag ? [input.filter.tag] : [])[0];
  const activityByCard = new Map<string, number>();
  const entries: MistakeEntry[] = [];

  for (const card of input.cards) {
    if (card.archivedAt !== null || card.status === 'archived') continue;
    const concept = concepts.get(card.conceptId);
    if (!concept) continue;
    const tags = normalizeTags(card.tags);
    if (tag && !tags.includes(tag)) continue;
    const attempts = [...(attemptsByCard.get(card.id) ?? [])]
      .sort((left, right) => timestamp(attemptActivity(right)) - timestamp(attemptActivity(left)));
    const wrongCount = attempts.filter((attempt) => attempt.verdict === 'wrong').length;
    const partialCount = attempts.filter((attempt) => attempt.verdict === 'partial').length;
    const hasLapses = concept.lapses >= 1 || concept.state === 'relearning';
    const hasWrong = wrongCount + partialCount > 0;
    if (!hasLapses && !hasWrong) continue;
    if (input.filter?.reason === 'lapses' && !hasLapses) continue;
    if (input.filter?.reason === 'wrong' && !hasWrong) continue;
    const currentRevision = card.currentRevisionId ? revisions.get(card.currentRevisionId) : undefined;
    const revision = currentRevision?.cardId === card.id ? currentRevision : latestRevisions.get(card.id);
    const lastAttemptAt = attempts[0] ? attemptActivity(attempts[0]) : null;
    activityByCard.set(card.id, timestamp(lastAttemptAt ?? card.updatedAt));
    const errors = attempts.find((attempt) => attempt.feedback?.observedErrors?.length);
    entries.push({
      cardId: card.id,
      cardStatus: card.status,
      conceptId: concept.id,
      conceptName: concept.name,
      question: revision?.question ?? '',
      answer: revision?.answer ?? '',
      evidenceExcerpt: revision?.evidenceExcerpt ?? '',
      sourceTitle: concept.sourceId ? sources.get(concept.sourceId)?.title ?? null : null,
      tags,
      lapses: concept.lapses,
      state: concept.state,
      wrongCount,
      partialCount,
      latestObservedErrors: [...(errors?.feedback?.observedErrors ?? [])],
      mistakeNote: card.mistakeNote ?? null,
      lastAttemptAt,
    });
  }

  const severity = (entry: MistakeEntry) => entry.lapses * 2 + entry.wrongCount * 3 + entry.partialCount;
  return entries.sort((left, right) =>
    Number(right.state === 'relearning') - Number(left.state === 'relearning')
    || severity(right) - severity(left)
    || (activityByCard.get(right.cardId) ?? 0) - (activityByCard.get(left.cardId) ?? 0)
    || left.cardId.localeCompare(right.cardId));
}

export function exportMistakeNotebookMarkdown(
  entries: MistakeEntry[],
  title = '折页错题复盘讲义',
): string {
  const lines = [`# ${title}`, '', `共 ${entries.length} 道错题`, ''];
  for (const [index, entry] of entries.entries()) {
    lines.push(`## ${index + 1}. ${entry.conceptName}`, '');
    if (entry.tags.length) lines.push(`标签：${entry.tags.join(' · ')}`, '');
    lines.push(
      `遗忘 ${entry.lapses} 次 · 判错 ${entry.wrongCount} 次 · 部分正确 ${entry.partialCount} 次`,
      '',
      '### 题目',
      '',
      stripClozeToPlainAnswer(entry.question).trim(),
      '',
      '### 参考答案',
      '',
      stripClozeToPlainAnswer(entry.answer).trim(),
      '',
    );
    if (entry.latestObservedErrors.length) {
      lines.push('### 易错点', '', ...entry.latestObservedErrors.map((error) => `- ${error}`), '');
    }
    if (entry.mistakeNote?.trim()) lines.push('### 我的复盘', '', entry.mistakeNote.trim(), '');
    if (entry.evidenceExcerpt.trim()) {
      lines.push(
        entry.sourceTitle ? `### 原文依据 · ${entry.sourceTitle}` : '### 原文依据',
        '',
        ...entry.evidenceExcerpt.trim().split(/\r?\n/).map((line) => `> ${line}`),
        '',
      );
    }
  }
  return redactSecretText(`${lines.join('\n').trimEnd()}\n`);
}
