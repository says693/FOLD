import { describe, expect, it } from 'vitest';

import {
  ankiField,
  contextAround,
  locateQuote,
  normalizeWhitespace,
  sha256Hex,
  splitSourceBlocks,
  verifyQuoteInText,
} from './source';

describe('splitSourceBlocks', () => {
  it('keeps a title as a display heading separate from the two body passages', () => {
    const content = '# 热力学笔记\n\n系统内能的变化等于传入系统的热量与外界对系统所做功之和。\n\n第二段：孤立系统的总能量保持守恒。';
    const blocks = splitSourceBlocks(content);
    expect(blocks.map((block) => block.isHeading)).toEqual([true, false, false]);
    expect(blocks.filter((block) => !block.isHeading)).toHaveLength(2);
    for (const block of blocks) {
      expect(content.slice(block.start, block.end)).toBe(block.text);
      expect(block.heading).toBe('热力学笔记');
    }
  });

  it('preserves exact UTF-16 offsets for Chinese paragraphs and headings', () => {
    const content =
      '# 材料 A · 青石镇档案室\n\n青石镇档案室规定：蓝色盒存放待登记条目，\n绿色盒存放已登记条目。\n\n## 登记流程\n\n管理员先核对编号。';
    const blocks = splitSourceBlocks(content);
    expect(blocks.map((b) => b.isHeading)).toEqual([true, false, true, false]);
    for (const block of blocks) {
      expect(content.slice(block.start, block.end)).toBe(block.text);
    }
    expect(blocks[1].heading).toBe('材料 A · 青石镇档案室');
    expect(blocks[3].heading).toBe('登记流程');
    expect(blocks[3].locator).toContain('§登记流程');
  });

  it('splits oversized blocks (>1400 chars) at sentence boundaries >=450 chars without losing UTF-16 alignment', () => {
    const sentence = '这是一条用于测试长段落自动切分的完整句子，确保单条引用不会吞没整份长文档。'; // 37 chars
    const longParagraph = sentence.repeat(50); // 1850 chars > 1400
    const blocks = splitSourceBlocks(longParagraph);
    expect(blocks.length).toBeGreaterThan(1);
    for (const block of blocks) {
      expect(longParagraph.slice(block.start, block.end)).toBe(block.text);
      expect(block.isHeading).toBe(false);
    }
    expect(blocks[0].text.length).toBeGreaterThanOrEqual(450);
  });

  it('returns empty array for whitespace-only content', () => {
    expect(splitSourceBlocks('  \r\n\n\t\n  ')).toEqual([]);
  });
});

describe('locateQuote & contextAround', () => {
  it('tracks matchCount and disambiguates duplicate quotes via prefix, suffix, and hintStart', () => {
    const text = '甲。重复句子。乙。重复句子。丙。';
    const secondIndex = text.indexOf('重复句子。', 5);
    const located = locateQuote(text, '重复句子。', {
      prefix: '乙。',
      suffix: '丙。',
      hintStart: 0,
    });
    expect(located).not.toBeNull();
    expect(located!.matchCount).toBe(2);
    expect(located!.ambiguous).toBe(true);
    expect(located!.confidence).toBe('context_disambiguated');
    expect(located!.startUtf16).toBe(secondIndex);
    expect(text.slice(located!.startUtf16, located!.endUtf16)).toBe('重复句子。');
  });

  it('reports exact_unique when a quote appears once', () => {
    const text = '前文。唯一的目标句子。后文。';
    const located = locateQuote(text, '唯一的目标句子。');
    expect(located).toMatchObject({
      matchCount: 1,
      ambiguous: false,
      confidence: 'exact_unique',
    });
  });

  it('returns null for missing or whitespace-only quotes', () => {
    expect(locateQuote('abc', 'xyz')).toBeNull();
    expect(locateQuote('abc', '   ')).toBeNull();
  });

  it('never splits UTF-16 surrogate pairs in contextAround', () => {
    const emoji = '😀'; // length 2 UTF-16 code units
    const content = `${emoji.repeat(10)}TARGET${emoji.repeat(10)}`;
    const start = content.indexOf('TARGET');
    const end = start + 'TARGET'.length;
    // Odd radius 3 would land inside a surrogate pair if not guarded
    const around = contextAround(content, start, end, 3);
    // Ensure no unpaired lone surrogates exist in prefix or suffix
    for (const part of [around.prefix, around.suffix]) {
      for (let i = 0; i < part.length; i += 1) {
        const code = part.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = part.charCodeAt(i + 1);
          expect(next).toBeGreaterThanOrEqual(0xdc00);
          expect(next).toBeLessThanOrEqual(0xdfff);
          i += 1;
        } else {
          expect(code < 0xdc00 || code > 0xdfff).toBe(true);
        }
      }
    }
  });
});

describe('sha256Hex, normalizeWhitespace, verifyQuoteInText, ankiField', () => {
  it('computes standard FIPS 180-4 SHA-256 digests synchronously', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    // Exact hash from docs/evidence/export-snapshot.json line 916
    expect(
      sha256Hex(
        '青石镇档案室规定：蓝色盒存放待登记条目，绿色盒存放已登记条目。管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。每日最多处理六个新条目。引用一段记录不等于核实了整份记录。',
      ),
    ).toBe('7a46caffdb90587243636df3597bc2bb2afa89b3dbafcd592b3620643bde059c');
  });

  it('verifies quotes ignoring internal whitespace differences', () => {
    expect(normalizeWhitespace('a \n b \t c')).toBe('abc');
    expect(verifyQuoteInText('登记完成后\n从蓝色盒移入绿色盒。', '登记完成后 从蓝色盒移入绿色盒。')).toBe(
      true,
    );
    expect(verifyQuoteInText('登记完成后从蓝色盒移入绿色盒。', '  ')).toBe(false);
  });

  it('escapes HTML, tabs, and newlines for Anki TSV', () => {
    expect(ankiField('a\tb\nc<d>&e\r\nf')).toBe('a    b<br>c&lt;d&gt;&amp;e<br>f');
  });
});
