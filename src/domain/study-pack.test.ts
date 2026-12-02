import { describe, expect, it } from 'vitest';

import { STARTER_STUDY_PACKS } from '../data/starter-packs';
import { DomainError } from './types';
import { parseStudyPack, serializeStudyPack } from './study-pack';

describe('fold-pack/1', () => {
  it('round-trips supported fields, normalizes tags, and strips unknown secret fields', () => {
    const raw = JSON.stringify({
      format: 'fold-pack/1',
      title: '测试包',
      description: '说明',
      tags: [' #英语 ', '英语', '复习'],
      apiKey: 'must-not-survive',
      cards: [{ conceptName: '词汇', question: '{{word}}', answer: '答案', token: 'must-not-survive', tags: ['#挖空'] }],
    });
    const parsed = parseStudyPack(raw);
    expect(parsed.tags).toEqual(['英语', '复习']);
    expect(parsed.cards[0].tags).toEqual(['挖空']);
    const serialized = serializeStudyPack(parsed);
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('must-not-survive');
    expect(parseStudyPack(serialized)).toEqual(parsed);
  });

  it('rejects invalid input with concise domain errors', () => {
    expect(() => parseStudyPack('{')).toThrow(DomainError);
    expect(() => parseStudyPack(JSON.stringify({ format: 'wrong', title: 'x', cards: [] })))
      .toThrowError('不支持的学习包格式。');
    expect(() => parseStudyPack(JSON.stringify({ format: 'fold-pack/1', title: 'x', cards: [] })))
      .toThrowError('学习包至少需要一张卡片。');
    expect(() => parseStudyPack(JSON.stringify({ format: 'fold-pack/1', title: 'x', cards: [{ question: 'Q' }] })))
      .toThrowError('学习包卡片缺少问题或答案。');
    expect(() => parseStudyPack(' '.repeat(2_000_001))).toThrowError('学习包超过 200 万字符上限。');
  });

  it('ships six substantial starter packs and keeps every evidence excerpt verbatim', () => {
    expect(STARTER_STUDY_PACKS.map((pack) => pack.id)).toEqual([
      'pack_cet_vocab',
      'pack_net_http',
      'pack_python_core',
      'pack_kaoyan_politics',
      'pack_learning_science',
      'pack_econ_basics',
    ]);
    for (const pack of STARTER_STUDY_PACKS) {
      expect(pack.cards.length).toBeGreaterThanOrEqual(5);
      expect(pack.cards.length).toBeLessThanOrEqual(8);
      if (pack.source) {
        for (const card of pack.cards) {
          if (card.evidenceExcerpt) expect(pack.source.content.includes(card.evidenceExcerpt)).toBe(true);
        }
      }
    }
    expect(STARTER_STUDY_PACKS.find((pack) => pack.id === 'pack_net_http')?.source).toBeDefined();
    expect(STARTER_STUDY_PACKS.find((pack) => pack.id === 'pack_kaoyan_politics')?.source).toBeDefined();
  });
});
