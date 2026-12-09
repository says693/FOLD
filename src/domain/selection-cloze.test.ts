import { describe, expect, it } from 'vitest';

import { extractClozeAnswers, stripClozeToPlainAnswer } from './cloze';
import { buildSelectionClozeDraft } from './selection-cloze';

function select(content: string, selected: string) {
  const startUtf16 = content.indexOf(selected);
  return buildSelectionClozeDraft({ content, startUtf16, endUtf16: startUtf16 + selected.length });
}

function draftFor(content: string, selected: string) {
  const result = select(content, selected);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error);
  const { draft } = result;
  expect(draft.evidenceExcerpt).toBe(content.slice(draft.evidenceStartUtf16, draft.evidenceEndUtf16));
  expect(stripClozeToPlainAnswer(draft.question)).toBe(draft.evidenceExcerpt);
  expect(extractClozeAnswers(draft.question)).toEqual([draft.answer]);
  return draft;
}

describe('buildSelectionClozeDraft', () => {
  it('preserves verbatim evidence and UTF-16 offsets with emoji before and inside the selection', () => {
    const content = '🛰️前文。  研究 🧠记忆 的机制。 下一句。';
    const draft = draftFor(content, ' 🧠记忆 ');
    expect(draft).toEqual({
      conceptName: '🧠记忆',
      question: '研究 {{c1::🧠记忆}} 的机制。',
      answer: '🧠记忆',
      evidenceExcerpt: '研究 🧠记忆 的机制。',
      evidenceStartUtf16: content.indexOf('研究'),
      evidenceEndUtf16: content.indexOf(' 下一句'),
    });
  });

  it.each([
    [-1, 2], [0, 0], [3, 2], [0, 100], [0.5, 2], [0, 2.5],
    [Number.NaN, 2], [0, Number.NaN], [Number.POSITIVE_INFINITY, 2], [0, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, 2],
  ])('rejects invalid bounds %s..%s', (startUtf16, endUtf16) => {
    expect(buildSelectionClozeDraft({ content: 'context', startUtf16, endUtf16 }).ok).toBe(false);
  });

  it('rejects empty content, whitespace-only selections, and split surrogate pairs', () => {
    expect(buildSelectionClozeDraft({ content: '', startUtf16: 0, endUtf16: 1 }).ok).toBe(false);
    expect(select('前面   后面', '   ').ok).toBe(false);
    expect(buildSelectionClozeDraft({ content: '前🧠后', startUtf16: 1, endUtf16: 2 }).ok).toBe(false);
    expect(buildSelectionClozeDraft({ content: '前🧠后', startUtf16: 2, endUtf16: 4 }).ok).toBe(false);
  });

  it.each(['词语\n跨行', '词语\r跨行', '词语\r\n跨行', '{{关键词', '关键词}}'])('rejects multiline or brace selection %j', (selected) => {
    expect(select(`上下文 ${selected} 结束。`, selected).ok).toBe(false);
  });

  it.each(['a', '7', '?', '🧠'])('rejects a single non-CJK code point %s', (selected) => {
    expect(select(`前文 ${selected} 后文。`, selected).ok).toBe(false);
  });

  it('accepts a single CJK character or two non-CJK code points', () => {
    expect(draftFor('学而时习之。', '学').answer).toBe('学');
    expect(draftFor('Use ab here.', 'ab').answer).toBe('ab');
    expect(draftFor('Use 🧠📚 here.', '🧠📚').answer).toBe('🧠📚');
  });

  it('limits selection length by code points rather than UTF-16 code units', () => {
    const selected = '🧠'.repeat(160);
    expect(draftFor(`前 ${selected} 后。`, selected).answer).toBe(selected);
    const tooLong = `${selected}📚`;
    expect(select(`前 ${tooLong} 后。`, tooLong).ok).toBe(false);
  });

  it.each(['整句内容。', 'An entire sentence!', '没有标点的整句'])('rejects full-sentence selection %s', (sentence) => {
    expect(select(`上一句。\n  ${sentence}  \n下一句。`, sentence)).toEqual({
      ok: false,
      error: '选区占满整句，建议只框选句子里的关键术语或短语以保留上下文。',
    });
  });

  it('does not borrow context from the next sentence when selection includes ending punctuation', () => {
    expect(select('整句内容。下一句仍有上下文。', '整句内容。').ok).toBe(false);
    expect(draftFor('保留上下文和关键词。下一句。', '关键词。').evidenceExcerpt).toBe('保留上下文和关键词。');
  });

  it.each(['。', '！', '？', '；', '.', '!', '?', ';', '\n', '\r', '\r\n'])('respects enclosing boundary %j', (boundary) => {
    const draft = draftFor(`前句${boundary}  本句包含关键术语和解释${boundary}后句`, '关键术语');
    expect(draft.evidenceExcerpt).toBe(`本句包含关键术语和解释${/[\r\n]/u.test(boundary) ? '' : boundary}`);
  });

  it.each([
    ['Earlier. A value of 3.14 explains the result. Later.', 'result', 'A value of 3.14 explains the result.'],
    ['Earlier. The result is 3.14 in this example. Later.', 'result', 'The result is 3.14 in this example.'],
    ['Earlier. Examples, e.g. memory, clarify the result. Later.', 'result', 'Examples, e.g. memory, clarify the result.'],
    ['Earlier. The result uses i.e. a restatement. Later.', 'result', 'The result uses i.e. a restatement.'],
    ['Earlier. The U.S. studies memory. Later.', 'memory', 'The U.S. studies memory.'],
    ['Earlier. Memory studies in the U.S. continue. Later.', 'Memory', 'Memory studies in the U.S. continue.'],
    ['Earlier. The U.S.A. studies memory. Later.', 'memory', 'The U.S.A. studies memory.'],
  ])('does not split decimals or abbreviations in %s', (content, selected, expected) => {
    expect(draftFor(content, selected).evidenceExcerpt).toBe(expected);
  });

  it('caps context at 180 code units per side without splitting emoji at either edge', () => {
    const content = `outside🧠${'左'.repeat(179)}关键词${'右'.repeat(179)}📚outside`;
    const draft = draftFor(content, '关键词');
    expect(draft.evidenceExcerpt).toBe(`${'左'.repeat(179)}关键词${'右'.repeat(179)}`);
    expect(draft.evidenceStartUtf16).toBe(content.indexOf('左'));
    expect(draft.evidenceEndUtf16).toBe(content.indexOf('📚'));
  });

  it('collapses concept whitespace, removes trailing punctuation, and truncates at 36 code points', () => {
    const selected = `alpha   beta ${'🧠'.repeat(40)}！？`;
    expect(draftFor(`说明 ${selected} 后文。`, selected).conceptName)
      .toBe(Array.from(`alpha beta ${'🧠'.repeat(40)}`).slice(0, 36).join(''));
    expect(draftFor('说明 alpha   beta!? 后文。', 'alpha   beta!?').conceptName).toBe('alpha beta');
    expect(draftFor('前文 ！？ 后文。', '！？').conceptName).toBe('阅读挖空卡');
  });

  it('accepts optional source titles without adding non-verbatim evidence', () => {
    const content = '这个术语需要上下文。';
    const result = buildSelectionClozeDraft({ content, startUtf16: 2, endUtf16: 4, sourceTitle: '来源标题' });
    expect(result.ok && result.draft.evidenceExcerpt).toBe(content);
  });
});
