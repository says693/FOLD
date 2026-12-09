import { describe, expect, it } from 'vitest';

import { extractCardsFromMarkdownSource, parseBatchCards } from './batch-cards';

describe('parseBatchCards', () => {
  it('parses Q/A blocks, aliases, concepts, and multiline answers', () => {
    const parsed = parseBatchCards(
      '\uFEFF#separator:tab\r\n概念：反射定律\r\n问：反射角如何确定？\r\n答：先找到法线。\r\n再比较入射角。\r\n\r\nQ: 光垂直入射时如何？\r\nA: 入射角为零。\r\n\r\nConcept: Python 控制流\r\n题目：for 循环如何工作？\r\n答案：依次处理可迭代对象中的元素。',
    );
    expect(parsed.detectedFormat).toBe('qa');
    expect(parsed.items).toEqual([
      {
        conceptName: '反射定律',
        question: '反射角如何确定？',
        answer: '先找到法线。\n再比较入射角。',
      },
      {
        conceptName: '光垂直入射时如何',
        question: '光垂直入射时如何？',
        answer: '入射角为零。',
      },
      {
        conceptName: 'Python 控制流',
        question: 'for 循环如何工作？',
        answer: '依次处理可迭代对象中的元素。',
      },
    ]);
  });

  it('parses supported front/back delimiters and bracketed concept names', () => {
    const parsed = parseBatchCards('[光学] 入射角 :: 反射角相等\n正面 ::: 背面\nHTTP 方法 -> GET 用于获取资源\n状态码 => 2xx 表示成功');
    expect(parsed.detectedFormat).toBe('delimiter');
    expect(parsed.items).toEqual([
      { conceptName: '光学', question: '入射角', answer: '反射角相等' },
      { conceptName: '正面', question: '正面', answer: '背面' },
      { conceptName: 'HTTP 方法', question: 'HTTP 方法', answer: 'GET 用于获取资源' },
      { conceptName: '状态码', question: '状态码', answer: '2xx 表示成功' },
    ]);
  });

  it('ignores Anki directives, parses TSV fields, and restores simple br tags', () => {
    const parsed = parseBatchCards('#separator:tab\n#html:true\n#tags:demo\n问题\t答案\t标签\t反射\n法线在哪里？\t入射点<br/>的垂线\t光学\t反射');
    expect(parsed.detectedFormat).toBe('tsv');
    expect(parsed.items).toEqual([
      { conceptName: '反射', question: '法线在哪里？', answer: '入射点\n的垂线', tags: ['光学'] },
    ]);
    expect(parseBatchCards('"GET, POST" , "请求方法"\n状态码,返回结果')).toMatchObject({
      detectedFormat: 'csv',
      items: [
        { conceptName: 'GET, POST', question: 'GET, POST', answer: '请求方法' },
        { conceptName: '状态码', question: '状态码', answer: '返回结果' },
      ],
    });
  });

  it('imports RFC-4180 CSV headers, quoted fields, escaped quotes, and multiline answers', () => {
    const parsed = parseBatchCards(
      '\uFEFF概念,问题,答案,标签\nHTTP,"GET, POST 是什么？","使用 ""GET"" 或 ""POST"" 获取资源。",网络;协议\n缓存,缓存是什么？,"保存响应，\n供后续使用。",web',
    );
    expect(parsed.detectedFormat).toBe('csv');
    expect(parsed.items).toEqual([
      { conceptName: 'HTTP', question: 'GET, POST 是什么？', answer: '使用 "GET" 或 "POST" 获取资源。', tags: ['网络', '协议'] },
      { conceptName: '缓存', question: '缓存是什么？', answer: '保存响应，\n供后续使用。', tags: ['web'] },
    ]);
  });

  it('skips unclosed CSV records and keeps tab-separated imports classified as TSV', () => {
    const malformed = parseBatchCards('question,answer\nfirst,usable\nbroken,"unclosed');
    expect(malformed.detectedFormat).toBe('csv');
    expect(malformed.items).toEqual([{ conceptName: 'first', question: 'first', answer: 'usable' }]);
    expect(malformed.skipped).toEqual([{ line: 3, reason: 'CSV 引号未闭合' }]);
    expect(parseBatchCards('问题\t答案\nQ\tA').detectedFormat).toBe('tsv');
  });

  it('pairs Markdown headings and body while ignoring fenced heading-like lines', () => {
    const parsed = parseBatchCards(
      '## **反射定律**\n\n反射角等于入射角。\n\n```md\n## 代码里的假标题\n```\n### 光的折返？\n\n光会沿原路返回。',
    );
    expect(parsed.detectedFormat).toBe('markdown');
    expect(parsed.items).toEqual([
      {
        conceptName: '反射定律',
        question: '请解释「反射定律」的核心内容。',
        answer: '反射角等于入射角。',
      },
      { conceptName: '光的折返？', question: '光的折返？', answer: '光会沿原路返回。' },
    ]);
    expect(parseBatchCards('```md\n## 不是实际章节\n```')).toMatchObject({
      detectedFormat: 'unknown',
      items: [],
    });
  });

  it('reports malformed blocks, rejects oversized fields, and deduplicates concept-question pairs', () => {
    const parsed = parseBatchCards(
      `Q: 重复问题？\nA: 正常答案。\n\nQ: 重复问题？\nA: 第二个答案。\n\nQ: ${'题'.repeat(501)}\nA: 太长题目。\n\nQ: 答案超长？\nA: ${'答'.repeat(4001)}\n\nQ: 缺答案？\n\n散落文本`,
    );
    expect(parsed.items).toHaveLength(1);
    expect(parsed.skipped.length).toBeGreaterThanOrEqual(5);
    expect(parsed.skipped.some(({ reason }) => reason.includes('重复'))).toBe(true);
    expect(parsed.skipped.some(({ reason }) => reason.includes('超过'))).toBe(true);
    expect(parsed.skipped.every(({ line, reason }) => line > 0 && reason.length > 0)).toBe(true);
  });

  it('handles delimiter priority, URL colons, and caps oversized input', () => {
    expect(parseBatchCards('Term :: Definition').items).toEqual([
      { conceptName: 'Term', question: 'Term', answer: 'Definition' },
    ]);
    expect(parseBatchCards('What is the scheme?\thttps://example.com').items).toEqual([
      { conceptName: 'What is the scheme', question: 'What is the scheme?', answer: 'https://example.com' },
    ]);
    const parsed = parseBatchCards('x'.repeat(500_001));
    expect(parsed.skipped.some(({ reason }) => reason.includes('截断'))).toBe(true);
    const started = performance.now();
    parseBatchCards(`x${' '.repeat(64_000)}`);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('parses Cloze cards, gathers trailing tags, and keeps color tokens intact', () => {
    const cloze = parseBatchCards('## 网络基础\nHTTP 使用 {{c1::请求—响应::通信模型}}。 #计算机 #协议');
    expect(cloze.detectedFormat).toBe('cloze');
    expect(cloze.items).toEqual([{
      conceptName: '网络基础',
      question: 'HTTP 使用 {{c1::请求—响应::通信模型}}。',
      answer: '答案：请求—响应\n完整：HTTP 使用 请求—响应。',
      tags: ['计算机', '协议'],
    }]);

    const tagged = parseBatchCards('Q: CSS 使用 #fff 颜色？ #前端\nA: #abcdef #考点');
    expect(tagged.items).toEqual([{
      conceptName: 'CSS 使用 #fff 颜色',
      question: 'CSS 使用 #fff 颜色？',
      answer: '#abcdef',
      tags: ['前端', '考点'],
    }]);
  });

  it('parses TSV third-column tags with commas, semicolons, whitespace, and optional hashes', () => {
    expect(parseBatchCards('问题\t答案\t标签\nDNS 做什么？\t解析域名\t#网络,考点;基础').items)
      .toEqual([{
        conceptName: 'DNS 做什么',
        question: 'DNS 做什么？',
        answer: '解析域名',
        tags: ['网络', '考点', '基础'],
      }]);
  });
});

describe('extractCardsFromMarkdownSource', () => {
  it('keeps exact UTF-16 anchors and safe context around emoji surrogate pairs', () => {
    const content =
      '# 🧪 化学笔记\n\n😀 氧化是物质失去电子并使化合价升高的过程。\n\n还原指物质得到电子且化合价降低。';
    const cards = extractCardsFromMarkdownSource(content, '化学');
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(content.slice(card.startUtf16, card.endUtf16)).toBe(card.quoteExact);
      expect(card.prefix).toBe(content.slice(Math.max(0, card.startUtf16 - card.prefix.length), card.startUtf16));
      expect(card.suffix).toBe(content.slice(card.endUtf16, card.endUtf16 + card.suffix.length));
      expect(card.heading).toBe('🧪 化学笔记');
      expect(card.locator).toContain('🧪 化学笔记');
    }
    expect(cards[0].startUtf16).toBe(content.indexOf('😀'));
  });

  it('extracts a useful non-definition sentence when the source has no definition wording', () => {
    const content = '# 网络\n\n客户端向服务器发送请求，服务器处理后返回响应。';
    const [card] = extractCardsFromMarkdownSource(content, '网络基础');
    expect(card.conceptName).toBe('网络');
    expect(card.answer).toBe('客户端向服务器发送请求，服务器处理后返回响应。');
    expect(card.question.length).toBeGreaterThan(8);
  });

  it('does not leak the definition answer into recall questions', () => {
    const [card] = extractCardsFromMarkdownSource('A byte is eight bits.', 'Bits');
    expect(card.question).not.toContain('eight bits');
    expect(card.answer).toBe('A byte is eight bits.');
    expect(card.quoteExact).toBe('A byte is eight bits.');
  });
});
