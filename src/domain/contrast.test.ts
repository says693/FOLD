import { describe, expect, it } from 'vitest';
import { findConfusedCardPairs } from './contrast';
import type { PracticeCardItem } from './types';

function card(cardId: string, overrides: Partial<PracticeCardItem> = {}): PracticeCardItem {
  return {
    cardId,
    conceptId: `concept-${cardId}`,
    conceptName: 'General concept',
    question: `Explain the purpose of ${cardId} in detail`,
    answer: `Answer for ${cardId}`,
    evidenceExcerpt: '',
    sourceTitle: null,
    sourceId: null,
    lapses: 0,
    state: 'review',
    dueOn: null,
    ...overrides,
  };
}

describe('findConfusedCardPairs', () => {
  it('skips exact plain-answer duplicates and near-identical questions', () => {
    const sameAnswers = findConfusedCardPairs([
      card('answer-cloze', {
        question: 'Explain how mitochondria produce usable cellular energy',
        answer: '{{c1::ATP production}}',
      }),
      card('answer-plain', {
        question: 'Describe the role of mitochondria in cellular energy',
        answer: 'ATP production',
      }),
    ]);
    const nearQuestions = findConfusedCardPairs([
      card('near-a', {
        question: 'Explain the process of cellular respiration in detail',
        answer: 'Breaks down glucose through multiple stages',
      }),
      card('near-b', {
        question: 'Explain the process of cellular respiration in details',
        answer: 'Produces usable energy from glucose molecules',
      }),
    ]);

    expect(sameAnswers).toEqual([]);
    expect(nearQuestions).toEqual([]);
  });

  it('strips cloze syntax from questions and answers before comparing', () => {
    const pairs = findConfusedCardPairs([
      card('cloze-a', {
        conceptName: '光合作用',
        question: '什么是{{c1::光合作用}}的主要产物？',
        answer: '{{c1::葡萄糖}}和氧气',
      }),
      card('cloze-b', {
        conceptName: '光合作用过程',
        question: '解释光合作用生成哪些产物',
        answer: '二氧化碳和水',
      }),
    ]);

    expect(pairs).toHaveLength(1);
    expect(pairs[0].id).toBe('cloze-a::cloze-b');
    expect(pairs[0].reason).toBe('similar_question');
    expect(pairs[0].sharedKeywords).toContain('光合');

    const samePlainAnswer = findConfusedCardPairs([
      card('cloze-answer', { question: 'What makes a planet habitable?', answer: '{{c1::Liquid water}}' }),
      card('plain-answer', { question: 'How does liquid water support life?', answer: 'Liquid water' }),
    ]);
    expect(samePlainAnswer).toEqual([]);
  });

  it('uses shared tags and source context, and boosts cards with lapse history', () => {
    const lowRisk = findConfusedCardPairs([
      card('tag-a', {
        conceptName: 'signal processing',
        question: 'How does a bird navigate during migration?',
        answer: 'Uses stars and magnetic fields',
        sourceId: 'shared-source',
        tags: ['Physics'],
      }),
      card('tag-b', {
        conceptName: 'signal analysis',
        question: 'Why do ocean tides change through the day?',
        answer: 'The Moon and Sun exert gravity',
        sourceId: 'shared-source',
        tags: ['physics'],
      }),
    ]);
    const highRisk = findConfusedCardPairs([
      card('tag-a', {
        conceptName: 'signal processing',
        question: 'How does a bird navigate during migration?',
        answer: 'Uses stars and magnetic fields',
        sourceId: 'shared-source',
        tags: ['Physics'],
        lapses: 2,
      }),
      card('tag-b', {
        conceptName: 'signal analysis',
        question: 'Why do ocean tides change through the day?',
        answer: 'The Moon and Sun exert gravity',
        sourceId: 'shared-source',
        tags: ['physics'],
        lapses: 1,
      }),
    ]);

    expect(lowRisk).toHaveLength(1);
    expect(lowRisk[0].reason).toBe('shared_tag');
    expect(lowRisk[0].sharedTags).toEqual(['Physics']);
    expect(lowRisk[0].sharedKeywords).toContain('signal');
    expect(highRisk[0].score).toBeGreaterThan(lowRisk[0].score);
  });

  it('keeps the first card when inputs repeat a card id', () => {
    const pairs = findConfusedCardPairs([
      card('reused', {
        question: 'What causes an eclipse of the Moon?',
        answer: "Earth's shadow",
      }),
      card('reused', {
        question: 'Explain DNA strands and double helices',
        answer: 'A DNA double helix',
      }),
      card('partner', {
        question: 'Describe DNA strands forming a double helix',
        answer: 'Bases pair across two strands',
      }),
    ]);

    expect(pairs.some(({ id }) => id === 'reused::partner')).toBe(false);
  });

  it('prioritizes high-lapse cards within the comparison window', () => {
    const cards = [
      ...Array.from({ length: 250 }, (_, index) => card(`filler-${index}`, {
        question: String.fromCodePoint(0x4e00 + index),
        answer: `Definition ${index}`,
      })),
      card('high-risk-a', {
        question: 'Explain the stages of a volcanic eruption',
        answer: 'Magma rises through a vent',
        lapses: 9,
      }),
      card('high-risk-b', {
        question: 'Describe the stages of volcanic eruptions',
        answer: 'Ash and lava are released',
        lapses: 8,
      }),
    ];

    const pairs = findConfusedCardPairs(cards);
    expect(pairs.some(({ id }) => id === 'high-risk-a::high-risk-b')).toBe(true);
  });

  it('uses same-source context when shared terms support a contrast', () => {
    const pairs = findConfusedCardPairs([
      card('source-a', {
        conceptName: 'freshwater algae',
        question: 'How do desert animals conserve water?',
        answer: 'They reduce water loss',
        sourceId: 'biology-source',
      }),
      card('source-b', {
        conceptName: 'freshwater plants',
        question: 'When do mountain glaciers melt fastest?',
        answer: 'During warm summer periods',
        sourceId: 'biology-source',
      }),
    ]);

    expect(pairs).toHaveLength(1);
    expect(pairs[0].reason).toBe('same_source');
    expect(pairs[0].sharedKeywords).toContain('freshwater');
  });

  it('returns deterministic pair ids, score ordering, and clamps maxPairs', () => {
    const cards = [
      card('a', {
        conceptName: 'algebra vectors',
        question: '熊猫寻找竹子',
        answer: 'Uses seasonal navigation',
        sourceId: 'algebra-source',
        tags: ['algebra'],
      }),
      card('b', {
        conceptName: 'algebra matrices',
        question: '企鹅捕捉鱼虾',
        answer: 'Groups of penguins live together',
        sourceId: 'algebra-source',
        tags: ['algebra'],
      }),
      card('c', {
        conceptName: 'physics energy',
        question: '火山喷出熔岩',
        answer: 'Water evaporates and condenses',
        sourceId: 'physics-source',
        tags: ['physics'],
      }),
      card('d', {
        conceptName: 'physics force',
        question: '海浪冲击礁石',
        answer: 'Gravity moves ocean water',
        sourceId: 'physics-source',
        tags: ['physics'],
      }),
    ];

    const pairs = findConfusedCardPairs(cards);
    expect(pairs.map(({ id }) => id)).toEqual(['a::b', 'c::d']);
    expect(findConfusedCardPairs([...cards].reverse()).map(({ id }) => id)).toEqual(['a::b', 'c::d']);
    expect(findConfusedCardPairs(cards, 1.8)).toHaveLength(1);
    expect(findConfusedCardPairs(cards, -2)).toEqual([]);
  });
});
