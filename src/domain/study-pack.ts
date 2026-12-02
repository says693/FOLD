import { normalizeTags } from './batch-cards';
import { redactSecretText } from './export';
import {
  DomainError,
  type StudyPackCard,
  type StudyPackV1,
} from './types';

export const STUDY_PACK_FORMAT = 'fold-pack/1' as const;
export const MAX_STUDY_PACK_CHARS = 2_000_000;
export const MAX_STUDY_PACK_CARDS = 500;

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanCard(value: unknown): StudyPackCard | null {
  const card = objectValue(value);
  if (!card) return null;
  const question = cleanString(card.question);
  const answer = cleanString(card.answer);
  if (!question || !answer) return null;
  const conceptName = cleanString(card.conceptName) || Array.from(question).slice(0, 48).join('');
  const evidenceExcerpt = cleanString(card.evidenceExcerpt);
  const tags = normalizeTags(Array.isArray(card.tags) ? card.tags.filter((tag): tag is string => typeof tag === 'string') : []);
  return {
    conceptName,
    question,
    answer,
    ...(evidenceExcerpt ? { evidenceExcerpt } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

export function serializeStudyPack(pack: Omit<StudyPackV1, 'format'>): string {
  const source = pack.source && typeof pack.source.title === 'string' && typeof pack.source.content === 'string'
    ? {
        title: redactSecretText(pack.source.title.trim()),
        ...(pack.source.kind ? { kind: redactSecretText(pack.source.kind) } : {}),
        content: redactSecretText(pack.source.content),
      }
    : undefined;
  const output: StudyPackV1 = {
    format: STUDY_PACK_FORMAT,
    title: redactSecretText(pack.title.trim()),
    description: redactSecretText(pack.description.trim()),
    ...(pack.category ? { category: redactSecretText(pack.category.trim()) } : {}),
    tags: normalizeTags(pack.tags.map((tag) => redactSecretText(tag))),
    ...(pack.exportedAt ? { exportedAt: redactSecretText(pack.exportedAt) } : {}),
    ...(source ? { source } : pack.source === null ? { source: null } : {}),
    cards: pack.cards.map((card) => cleanCard(card)).filter((card): card is StudyPackCard => card !== null)
      .map((card) => ({
        conceptName: redactSecretText(card.conceptName),
        question: redactSecretText(card.question),
        answer: redactSecretText(card.answer),
        ...(card.evidenceExcerpt ? { evidenceExcerpt: redactSecretText(card.evidenceExcerpt) } : {}),
        ...(card.tags ? { tags: normalizeTags(card.tags.map((tag) => redactSecretText(tag))) } : {}),
      })),
  };
  return JSON.stringify(output, null, 2);
}

export function parseStudyPack(rawJson: string): StudyPackV1 {
  if (rawJson.length > MAX_STUDY_PACK_CHARS) {
    throw new DomainError('study_pack_too_large', '学习包超过 200 万字符上限。');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    throw new DomainError('study_pack_invalid_json', '学习包不是有效的 JSON。');
  }
  const root = objectValue(raw);
  if (!root || root.format !== STUDY_PACK_FORMAT) {
    throw new DomainError('study_pack_format', '不支持的学习包格式。');
  }
  const title = cleanString(root.title);
  if (!title) throw new DomainError('study_pack_title', '学习包标题不能为空。');
  if (!Array.isArray(root.cards) || root.cards.length === 0) {
    throw new DomainError('study_pack_cards', '学习包至少需要一张卡片。');
  }
  if (root.cards.length > MAX_STUDY_PACK_CARDS) {
    throw new DomainError('study_pack_too_many_cards', '学习包卡片数量超过 500 张上限。');
  }
  const cards = root.cards.map(cleanCard);
  if (cards.some((card) => card === null)) {
    throw new DomainError('study_pack_card_incomplete', '学习包卡片缺少问题或答案。');
  }

  let source: StudyPackV1['source'];
  if (root.source === null) {
    source = null;
  } else if (root.source !== undefined) {
    const rawSource = objectValue(root.source);
    const sourceTitle = cleanString(rawSource?.title);
    const content = typeof rawSource?.content === 'string' ? rawSource.content : '';
    if (!rawSource || !sourceTitle || !content.trim()) {
      throw new DomainError('study_pack_source', '学习包原文需要标题和正文。');
    }
    const kind = cleanString(rawSource.kind);
    source = { title: sourceTitle, ...(kind ? { kind } : {}), content };
  }

  const description = cleanString(root.description);
  const category = cleanString(root.category);
  const exportedAt = cleanString(root.exportedAt);
  const tags = normalizeTags(Array.isArray(root.tags) ? root.tags.filter((tag): tag is string => typeof tag === 'string') : []);
  return {
    format: STUDY_PACK_FORMAT,
    title,
    description,
    ...(category ? { category } : {}),
    tags,
    ...(exportedAt ? { exportedAt } : {}),
    ...(source !== undefined ? { source } : {}),
    cards: cards as StudyPackCard[],
  };
}
