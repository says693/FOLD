import { describe, expect, it } from 'vitest';

import rawCatalog from '../data/study-sources.v1.json';
import {
  buildCustomSource,
  findCatalogSources,
  getBundledCatalog,
  isCustomMaterial,
  subjectKey,
  validateCatalog,
  validateTopicInput,
} from './study-catalog';

describe('bundled study-sources.v1.json catalog', () => {
  it('validates bundled catalog with all 5 curated topics', () => {
    const catalog = getBundledCatalog();
    expect(catalog.version).toBe(1);
    expect(catalog.topics).toHaveLength(5);
    expect(catalog.topics.map((t) => t.id)).toEqual([
      'optics-reflection',
      'algebra-linear-equations',
      'python-control-flow',
      'network-http-basics',
      'chemistry-redox',
    ]);
  });

  it('rejects malformed catalogs (bad version, duplicate alias, http URL, bad note punctuation)', () => {
    const clone = () => JSON.parse(JSON.stringify(rawCatalog));

    const badVer = clone();
    badVer.version = 2;
    expect(validateCatalog(badVer)).toBeNull();

    const badUrl = clone();
    badUrl.topics[1].url = 'http://www.siyavula.com/';
    expect(validateCatalog(badUrl)).toBeNull();

    const dupAlias = clone();
    dupAlias.topics[1].aliases[0] = '物理';
    expect(validateCatalog(dupAlias)).toBeNull();

    const badNote = clone();
    badNote.topics[1].notes[0] = '包含两句话。第二句不应通过。';
    expect(validateCatalog(badNote)).toBeNull();

    const extraField = clone();
    extraField.topics[0].extra = true;
    expect(validateCatalog(extraField)).toBeNull();
  });

  it('normalizes natural phrasings and resolves all 5 topics accurately', () => {
    expect(subjectKey('我想学数学。')).toBe('数学');
    expect(subjectKey('我刚开始学 Python，想弄懂循环。')).toBe('python 控制流');

    const cases: Array<[string, string]> = [
      ['物理', 'optics-reflection'],
      ['Law  of Reflection', 'optics-reflection'],
      ['我想学数学', 'algebra-linear-equations'],
      ['方程', 'algebra-linear-equations'],
      ['零基础学 Python', 'python-control-flow'],
      ['for循环', 'python-control-flow'],
      ['HTTP', 'network-http-basics'],
      ['计算机网络', 'network-http-basics'],
      ['氧化还原', 'chemistry-redox'],
      ['redox reaction', 'chemistry-redox'],
    ];

    for (const [query, expectedId] of cases) {
      const found = findCatalogSources(query);
      expect(found, `query=${query}`).toHaveLength(1);
      expect(found[0].id).toBe(expectedId);
      expect(found[0].text.endsWith('。')).toBe(true);
    }
  });

  it('rejects unsupported subjects cleanly without guessing', () => {
    for (const unsupported of [
      '',
      '   ',
      '生物',
      '物理热力学',
      'Python 并发',
      '光的反射和折射',
      '我想学习零基础学 Python',
    ]) {
      expect(findCatalogSources(unsupported), `query=${unsupported}`).toEqual([]);
    }
  });
});

describe('custom study material validation (40-4000 chars or 自定义：)', () => {
  it('builds custom source for prefixed or >=40-char material', () => {
    const prefixed = '自定义：# 细胞膜结构\n磷脂双分子层构成细胞膜的基本支架。';
    expect(isCustomMaterial(prefixed)).toBe(true);
    const found = findCatalogSources(prefixed);
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe('custom-user-source');
    expect(found[0].title).toBe('细胞膜结构');
    expect(found[0].text).toContain('磷脂双分子层');

    const longText =
      '这是一段超过四十个字的自定义学习笔记：热力学第一定律说明能量既不能凭空产生，也不能凭空消失，只能从一种形式转化为另一种形式。';
    expect(longText.length).toBeGreaterThanOrEqual(40);
    const longFound = findCatalogSources(longText);
    expect(longFound).toHaveLength(1);
    expect(longFound[0].text).toBe(longText);
  });

  it('accepts exactly 4000 code points of custom material including supplementary characters', () => {
    const body = '字'.repeat(3999) + '🔬';
    const topic = `自定义：\n${body}`;

    expect(validateTopicInput(topic)).toBe(topic);
    expect(buildCustomSource(topic)?.text).toBe(body);
  });

  it('rejects empty, too-short, control-char, and >4000-char inputs cleanly', () => {
    expect(buildCustomSource('自定义：太短')).toBeNull();
    expect(() => validateTopicInput('')).toThrow();
    expect(() => validateTopicInput('自定义：太短')).toThrow();
    expect(() => validateTopicInput('物理\n换行')).toThrow();
    expect(() => validateTopicInput('自定义：' + '字'.repeat(4001))).toThrow();
  });
});
